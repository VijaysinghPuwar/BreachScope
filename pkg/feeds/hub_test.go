package feeds

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/VijaysinghPuwar/BreachScope/pkg/geoip"
	"github.com/VijaysinghPuwar/BreachScope/pkg/store"
)

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

// The browser sorts by the same rule (web/src/data/events.ts eventTime), so a
// record sits in the same place whoever sorted it.
func TestEventTimePrecedence(t *testing.T) {
	observed, reported, ingested := testNow.Add(-time.Hour), testNow.Add(-2*time.Hour), testNow
	e := store.Event{ObservedAt: &observed, ReportedAt: &reported, IngestedAt: ingested}
	if got := eventTime(e); !got.Equal(observed) {
		t.Errorf("observed first: got %v", got)
	}
	e.ObservedAt = nil
	if got := eventTime(e); !got.Equal(reported) {
		t.Errorf("then reported: got %v", got)
	}
	e.ReportedAt = nil
	if got := eventTime(e); !got.Equal(ingested) {
		t.Errorf("then ingested: got %v", got)
	}
}

func TestAbusechFeedsAreOffWithoutAKey(t *testing.T) {
	t.Setenv("ABUSECH_AUTH_KEY", "")
	srcs := Default()
	h := NewHub(srcs[:2], &http.Client{Transport: refuse{t}}, nil, quiet)
	snap := h.Snapshot(context.Background())
	for _, s := range snap.Sources {
		if s.Disabled != abusechNeedsKey || s.LastError != "" || s.LastSuccess != nil {
			t.Errorf("%s: %+v", s.Name, s)
		}
	}
}

// refuse fails the test if anything is requested.
type refuse struct{ t *testing.T }

func (r refuse) RoundTrip(req *http.Request) (*http.Response, error) {
	r.t.Errorf("unexpected request to %s", req.URL.Host)
	return nil, io.ErrUnexpectedEOF
}

func TestAbusechKeyIsUsedAndNeverPublished(t *testing.T) {
	const key = "test-key-0123456789"
	t.Setenv("ABUSECH_AUTH_KEY", key)
	srcs := Default()[:2]
	for i, want := range []string{
		"https://threatfox-api.abuse.ch/v2/files/exports/" + key + "/recent.json",
		"https://urlhaus-api.abuse.ch/v2/files/exports/" + key + "/recent.csv",
	} {
		if srcs[i].FeedURL != want || srcs[i].Disabled != "" {
			t.Errorf("%s: url %q disabled %q", srcs[i].Name, srcs[i].FeedURL, srcs[i].Disabled)
		}
	}

	// A closed server makes the HTTP client fail with an error that quotes the
	// request URL, which is where the key would leak.
	dead := httptest.NewServer(http.NotFoundHandler())
	dead.Close()
	for i := range srcs {
		srcs[i].FeedURL = dead.URL + "/exports/" + key + "/recent"
	}
	// And a parser that echoes its input must not leak it either.
	echo := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, r.URL.Path)
	}))
	defer echo.Close()
	srcs = append(srcs, Source{
		Name: "Echo", FeedURL: echo.URL + "/" + key, Secret: key, MinInterval: time.Minute,
		Parse: func(b []byte, _ *geoip.DB, _ time.Time) ([]store.Event, error) {
			return nil, fmt.Errorf("bad body %s", b)
		},
	})
	var logged bytes.Buffer
	h := NewHub(srcs, http.DefaultClient, nil, slog.New(slog.NewTextHandler(&logged, nil)))
	enc, err := h.EncodedSnapshot(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range h.Snapshot(context.Background()).Sources {
		if s.LastError == "" {
			t.Errorf("%s: the failure was not reported", s.Name)
		}
	}
	if strings.Contains(string(enc.JSON), key) || strings.Contains(logged.String(), key) {
		t.Fatalf("the key leaked\nresponse: %s\nlog: %s", enc.JSON, logged.String())
	}
}

// Records arrive as a JSON object, which Go walks in random order. Equal times
// must still give one order, or every refresh reshuffles the feed.
func TestSameSecondRecordsKeepOneOrder(t *testing.T) {
	recs := map[string]any{}
	for i := range 40 {
		recs[fmt.Sprint(2000000+i)] = []map[string]any{{
			"ioc_value": "a.example", "ioc_type": "domain", "threat_type": "botnet_cc",
			"first_seen_utc": "2026-10-14 19:00:00", "confidence_level": 50,
		}}
	}
	body, _ := json.Marshal(recs)
	first := must(parseThreatFox(body, nil, testNow))
	for range 10 {
		again := must(parseThreatFox(body, nil, testNow))
		for i := range first {
			if first[i].UID != again[i].UID {
				t.Fatalf("order changed at %d", i)
			}
		}
	}
}

func TestSeveralIndicatorsUnderOneIDStayDistinct(t *testing.T) {
	body := []byte(`{"7":[
	 {"ioc_value":"a.example","ioc_type":"domain","threat_type":"botnet_cc","first_seen_utc":"2026-10-14 19:00:00","confidence_level":50},
	 {"ioc_value":"b.example","ioc_type":"domain","threat_type":"botnet_cc","first_seen_utc":"2026-10-14 19:00:00","confidence_level":50}]}`)
	evs := must(parseThreatFox(body, nil, testNow))
	if len(evs) != 2 || evs[0].UID == evs[1].UID {
		t.Fatalf("got %+v", evs)
	}
}

func TestURLhausRejectsAnUnknownLayout(t *testing.T) {
	for name, body := range map[string]string{
		"missing column": "# id,dateadded,url\n\"1\",\"2026-10-14 18:47:06\",\"http://x.example/\"\n",
		"error page":     "<html><body>unknown auth key</body></html>",
	} {
		if evs, err := parseURLhaus([]byte(body), nil, testNow); err == nil {
			t.Errorf("%s: accepted as %d records", name, len(evs))
		}
	}
}

// The URLs are written by attackers, so a row can be broken on purpose.
func TestURLhausSkipsOnlyTheBrokenRow(t *testing.T) {
	good := func(id string) string {
		return `"` + id + `","2026-10-14 18:47:06","http://x.example/` + id + `","online","","malware_download","None","https://urlhaus.abuse.ch/url/` + id + `/","tester"` + "\n"
	}
	body := "# " + urlhausColumns + "\n" + good("1") +
		`"2","2026-10-14 18:47:06","http://x.example/a","b","online","","malware_download","None","","tester"` + "\n" + good("3")
	if evs := must(parseURLhaus([]byte(body), nil, testNow)); len(evs) != 2 {
		t.Fatalf("got %d records, want the 2 good ones", len(evs))
	}
}

// A dropped connection is retried soon. A refusal waits for the full interval.
func TestRetryAfterFailure(t *testing.T) {
	for _, tc := range []struct {
		name  string
		code  int
		after time.Duration
	}{
		{"server error", http.StatusBadGateway, retryAfter},
		{"rate limited", http.StatusTooManyRequests, time.Hour},
		{"gone", http.StatusGone, time.Hour},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var hits atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				hits.Add(1)
				w.WriteHeader(tc.code)
			}))
			defer srv.Close()
			now := testNow
			h := NewHub([]Source{{Name: "Down", FeedURL: srv.URL, MinInterval: time.Hour, Parse: parseFeodo}}, srv.Client(), nil, quiet)
			h.now = func() time.Time { return now }
			ask := func(at time.Duration) int32 {
				now = testNow.Add(at)
				h.Snapshot(context.Background())
				return hits.Load()
			}
			if n := ask(0); n != 1 {
				t.Fatalf("first request: %d", n)
			}
			if n := ask(tc.after - time.Second); n != 1 {
				t.Fatalf("asked again early: %d requests", n)
			}
			if n := ask(tc.after); n != 2 {
				t.Fatalf("not asked again when due: %d requests", n)
			}
		})
	}
}

// slowHub has one feed that answers at once and one that waits for release.
func slowHub(t *testing.T) (*Hub, func()) {
	body := fixture(t, "feodo.json")
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/slow" {
			<-release
		}
		_, _ = w.Write(body)
	}))
	t.Cleanup(srv.Close)
	mk := func(name, path string) Source {
		return Source{Name: name, DataClass: "indicator", FeedURL: srv.URL + path, MinInterval: time.Hour, Parse: parseFeodo}
	}
	return NewHub([]Source{mk("Quick", "/quick"), mk("Slow", "/slow")}, srv.Client(), nil, quiet), func() { close(release) }
}

// One slow feed must not hold back the others, and the short reply must not be
// cached as if it were complete.
func TestSlowFeedDoesNotBlockTheRest(t *testing.T) {
	h, release := slowHub(t)
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	first, err := h.EncodedSnapshot(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var snap Snapshot
	if err := json.Unmarshal(first.JSON, &snap); err != nil {
		t.Fatal(err)
	}
	if !first.Partial || snap.Sources[0].Records != 1 || snap.Sources[1].LastSuccess != nil {
		t.Fatalf("partial=%v sources=%+v", first.Partial, snap.Sources)
	}

	release()
	second, err := h.EncodedSnapshot(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(second.JSON, &snap); err != nil {
		t.Fatal(err)
	}
	if second.Partial || second.ETag == first.ETag || snap.Sources[1].Records != 1 {
		t.Fatalf("after the slow feed: partial=%v sources=%+v", second.Partial, snap.Sources)
	}
}

func fullHub(tb testing.TB) *Hub {
	src := Source{Name: "Bench", DataClass: "indicator", MinInterval: time.Hour}
	h := NewHub([]Source{src}, nil, nil, quiet)
	st := h.state["Bench"]
	st.nextDue, st.lastSuccess = time.Now().Add(time.Hour), time.Now()
	for i := range MaxEvents {
		at := testNow.Add(-time.Duration(i*7919%MaxEvents) * time.Second)
		e := base(src, fmt.Sprint(i), testNow)
		e.ReportedAt = &at
		e.Attrs["malware"] = "Example"
		st.events = append(st.events, e)
	}
	if _, err := h.EncodedSnapshot(context.Background()); err != nil {
		tb.Fatal(err)
	}
	return h
}

// A cached reply must not rebuild the snapshot. Building allocates several
// copies of 3,000 events, so the allocation count shows it plainly.
func TestCachedSnapshotIsNotRebuilt(t *testing.T) {
	h := fullHub(t)
	n := testing.AllocsPerRun(50, func() { _, _ = h.EncodedSnapshot(context.Background()) })
	if n > 2 {
		t.Fatalf("%.0f allocations for a cached reply", n)
	}
}

func BenchmarkEncodedSnapshotCached(b *testing.B) {
	h := fullHub(b)
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			_, _ = h.EncodedSnapshot(context.Background())
		}
	})
}
