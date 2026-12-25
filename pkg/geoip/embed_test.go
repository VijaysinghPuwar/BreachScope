//go:build geoembed

package geoip

import (
	"net/netip"
	"testing"
)

// Runs only with -tags geoembed, against the real DB-IP files the production
// build compiles in. CI fetches them the same way Vercel does.
func TestEmbeddedDatabasesLocateAKnownAddress(t *testing.T) {
	db, ok, err := OpenEmbedded()
	if err != nil || !ok {
		t.Fatalf("embedded databases: ok=%v err=%v", ok, err)
	}
	defer db.Close()
	loc, found := db.Lookup(netip.MustParseAddr("8.8.8.8"))
	if !found || loc.CountryCode == "" || loc.CountryName == "" || loc.ASN == 0 {
		t.Fatalf("8.8.8.8: %+v found=%v", loc, found)
	}
	if loc.HasPoint && (loc.Lat < -90 || loc.Lat > 90 || loc.Lon < -180 || loc.Lon > 180) {
		t.Fatalf("coordinates out of range: %+v", loc)
	}
}
