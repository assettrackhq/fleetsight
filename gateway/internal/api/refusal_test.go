package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"testing"

	"github.com/assettrackhq/fleetsight/gateway/internal/ingest"
)

// TestEveryCodeIsInTheFixture holds the three lists to one: the Code constants declared in
// this package, the codes slice, and the fixture the platform reads.
func TestEveryCodeIsInTheFixture(t *testing.T) {
	raw, err := os.ReadFile("testdata/error-codes.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture []string
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	var listed []string
	for _, c := range codes {
		listed = append(listed, string(c))
	}
	if !slices.Equal(listed, fixture) {
		t.Fatalf("codes %v, fixture %v", listed, fixture)
	}

	declared := declaredCodes(t)
	slices.Sort(declared)
	sorted := slices.Sorted(slices.Values(fixture))
	if !slices.Equal(declared, sorted) {
		t.Fatalf("declared %v, fixture %v", declared, sorted)
	}
}

func declaredCodes(t *testing.T) []string {
	t.Helper()
	pkgs, err := parser.ParseDir(token.NewFileSet(), ".", func(fi os.FileInfo) bool { return true }, 0)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, pkg := range pkgs {
		for _, f := range pkg.Files {
			ast.Inspect(f, func(n ast.Node) bool {
				spec, ok := n.(*ast.ValueSpec)
				if !ok || spec.Type == nil {
					return true
				}
				if id, ok := spec.Type.(*ast.Ident); !ok || id.Name != "Code" {
					return true
				}
				for _, v := range spec.Values {
					if lit, ok := v.(*ast.BasicLit); ok {
						var s string
						_, _ = fmt.Sscanf(lit.Value, "%q", &s)
						out = append(out, s)
					}
				}
				return true
			})
		}
	}
	return out
}

func TestAFailureSaysWhetherTheCameraWasThereAndWhetherItAnswered(t *testing.T) {
	cases := []struct {
		err    error
		status int
		code   Code
	}{
		{ingest.ErrNotConnected, http.StatusConflict, CodeNotConnected},
		{fmt.Errorf("ask: %w", context.DeadlineExceeded), http.StatusGatewayTimeout, CodeNoAnswer},
		{fmt.Errorf("write: %w", os.ErrDeadlineExceeded), http.StatusGatewayTimeout, CodeNoAnswer},
		{errors.New("connection reset"), http.StatusBadGateway, CodeFailed},
	}
	for _, c := range cases {
		rec := httptest.NewRecorder()
		fail(rec, "cam1", c.err)
		var got refusal
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if rec.Code != c.status || got.Code != c.code || got.Ident != "cam1" || got.Error == "" {
			t.Fatalf("%v: status %d, body %+v", c.err, rec.Code, got)
		}
	}
}
