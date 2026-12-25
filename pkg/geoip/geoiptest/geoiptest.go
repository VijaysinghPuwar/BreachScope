// Package geoiptest builds small databases in the DB-IP Lite layout, so tests
// that need a location run everywhere without the real files, which are too
// large for Git.
package geoiptest

import (
	"net"
	"os"
	"path/filepath"
	"testing"

	"github.com/maxmind/mmdbwriter"
	"github.com/maxmind/mmdbwriter/mmdbtype"

	"github.com/VijaysinghPuwar/BreachScope/pkg/geoip"
)

// The addresses the databases know. Everything else is unknown.
const (
	CityIP    = "8.8.8.8" // has a city, a point and an ASN
	CountryIP = "8.8.4.4" // country only, with the country's centre as its point
)

func country(code, name string) mmdbtype.Map {
	return mmdbtype.Map{"iso_code": mmdbtype.String(code), "names": mmdbtype.Map{"en": mmdbtype.String(name)}}
}

func point(lat, lon float64) mmdbtype.Map {
	return mmdbtype.Map{"latitude": mmdbtype.Float64(lat), "longitude": mmdbtype.Float64(lon)}
}

func write(t testing.TB, path, kind string, rows map[string]mmdbtype.Map) {
	t.Helper()
	tree, err := mmdbwriter.New(mmdbwriter.Options{DatabaseType: kind, RecordSize: 24})
	if err != nil {
		t.Fatal(err)
	}
	for ip, value := range rows {
		if err := tree.Insert(&net.IPNet{IP: net.ParseIP(ip).To4(), Mask: net.CIDRMask(32, 32)}, value); err != nil {
			t.Fatal(err)
		}
	}
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tree.WriteTo(f); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
}

// Open returns the test databases. They are closed when the test ends.
func Open(t testing.TB) *geoip.DB {
	t.Helper()
	dir := t.TempDir()
	write(t, filepath.Join(dir, "dbip-city-lite.mmdb"), "DBIP-City-Lite", map[string]mmdbtype.Map{
		CityIP: {
			"city":     mmdbtype.Map{"names": mmdbtype.Map{"en": mmdbtype.String("Mountain View")}},
			"country":  country("US", "United States"),
			"location": point(37.4, -122.1),
		},
		CountryIP: {"country": country("us", "United States"), "location": point(39.8, -98.6)},
	})
	write(t, filepath.Join(dir, "dbip-asn-lite.mmdb"), "DBIP-ASN-Lite", map[string]mmdbtype.Map{
		CityIP: {
			"autonomous_system_number":       mmdbtype.Uint32(15169),
			"autonomous_system_organization": mmdbtype.String("Google LLC"),
		},
	})
	db, err := geoip.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	return db
}
