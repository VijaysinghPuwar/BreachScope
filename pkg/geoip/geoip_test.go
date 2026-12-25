package geoip_test

import (
	"net/netip"
	"testing"

	"github.com/VijaysinghPuwar/BreachScope/pkg/geoip"
	"github.com/VijaysinghPuwar/BreachScope/pkg/geoip/geoiptest"
)

func TestLookupCityRecordHasAPoint(t *testing.T) {
	loc, ok := geoiptest.Open(t).Lookup(netip.MustParseAddr(geoiptest.CityIP))
	want := geoip.Location{
		City: "Mountain View", CountryCode: "US", CountryName: "United States",
		Lat: 37.4, Lon: -122.1, HasPoint: true, ASN: 15169, ASName: "Google LLC",
	}
	if !ok || loc != want {
		t.Fatalf("got %+v ok=%v, want %+v", loc, ok, want)
	}
	if m := loc.Method(ok); m != geoip.MethodCity {
		t.Errorf("method %q", m)
	}
}

// DB-IP gives country-only records the country's centre as a point. Drawing it
// would claim a precision the data does not have.
func TestLookupCountryRecordHasNoPoint(t *testing.T) {
	loc, ok := geoiptest.Open(t).Lookup(netip.MustParseAddr(geoiptest.CountryIP))
	if !ok || loc.CountryCode != "US" || loc.HasPoint || loc.Lat != 0 || loc.Lon != 0 || loc.ASN != 0 {
		t.Fatalf("got %+v ok=%v", loc, ok)
	}
	if m := loc.Method(ok); m != geoip.MethodCountry {
		t.Errorf("method %q", m)
	}
}

func TestLookupRejectsNonPublicAndUnknown(t *testing.T) {
	db := geoiptest.Open(t)
	for _, s := range []string{"10.0.0.1", "192.168.1.1", "127.0.0.1", "::1", "fe80::1", "0.0.0.0", "9.9.9.9"} {
		loc, ok := db.Lookup(netip.MustParseAddr(s))
		if ok || loc.Method(ok) != geoip.MethodNone {
			t.Errorf("%s should not be located: %+v", s, loc)
		}
	}
}

func TestNilDBIsSafe(t *testing.T) {
	var db *geoip.DB
	if _, ok := db.Lookup(netip.MustParseAddr("8.8.8.8")); ok {
		t.Fatal("nil DB returned a location")
	}
	db.Close()
}
