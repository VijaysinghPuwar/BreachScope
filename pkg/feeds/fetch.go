package feeds

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/VijaysinghPuwar/BreachScope/pkg/store"
)

// maxBody guards memory: the largest feed (URLhaus recent) is about 20 MB.
const maxBody = 64 << 20

// publicError drops what must not reach the logs or the Status page: Go's HTTP
// errors quote the request URL, and some feeds carry their key in the path.
func (s Source) publicError(err error) error {
	if err == nil {
		return nil
	}
	var ue *url.Error
	if errors.As(err, &ue) {
		err = fmt.Errorf("could not reach %s: %w", s.Name, ue.Err)
	}
	if s.Secret != "" && strings.Contains(err.Error(), s.Secret) {
		err = errors.New(strings.ReplaceAll(err.Error(), s.Secret, "[key]"))
	}
	return err
}

type statusError struct {
	code int
	msg  string
}

func (e statusError) Error() string { return e.msg }

// refused reports a 4xx: the operator said no or slow down, so asking again
// early would be rude and would not help.
func refused(err error) bool {
	var se statusError
	return errors.As(err, &se) && se.code >= 400 && se.code < 500
}

func (h *Hub) fetch(ctx context.Context, s Source, lastModified, etag string, now time.Time) (
	evs []store.Event, newLM, newETag string, notModified bool, err error,
) {
	defer func() { err = s.publicError(err) }()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.FeedURL, nil)
	if err != nil {
		return nil, "", "", false, err
	}
	req.Header.Set("User-Agent", UserAgent)
	req.Header.Set("Accept", "application/json")
	for k, v := range s.Header {
		req.Header.Set(k, v)
	}
	if lastModified != "" {
		req.Header.Set("If-Modified-Since", lastModified)
	}
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}

	resp, err := h.client.Do(req)
	if err != nil {
		return nil, "", "", false, err
	}
	defer resp.Body.Close()

	switch {
	case resp.StatusCode == http.StatusNotModified:
		return nil, "", "", true, nil
	case resp.StatusCode == http.StatusTooManyRequests:
		return nil, "", "", false, statusError{resp.StatusCode, fmt.Sprintf("rate limited by %s (429)", s.Name)}
	case resp.StatusCode != http.StatusOK:
		return nil, "", "", false, statusError{resp.StatusCode, fmt.Sprintf("%s returned %s", s.Name, resp.Status)}
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBody))
	if err != nil {
		return nil, "", "", false, fmt.Errorf("read %s: %w", s.Name, err)
	}
	if s.Verify != nil {
		if err := s.Verify(resp.Header, body, now); err != nil {
			return nil, "", "", false, fmt.Errorf("verify %s: %w", s.Name, err)
		}
	}
	evs, err = s.Parse(body, h.geo, now)
	if err != nil {
		return nil, "", "", false, fmt.Errorf("parse %s: %w", s.Name, err)
	}
	return evs, resp.Header.Get("Last-Modified"), resp.Header.Get("ETag"), false, nil
}
