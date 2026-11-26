/*!
 * hepos.js — HTRS07 (το «WGS84» του HEPOS) ⇄ ΕΓΣΑ87, με την επίσημη μέθοδο του Κτηματολογίου:
 *   «Μοντέλο μετασχηματισμού συντεταγμένων μεταξύ HTRS07 και ΕΓΣΑ87», ΤΑΤΜ ΑΠΘ / Κτηματολόγιο Α.Ε., Οκτ. 2008.
 *
 *   Ευθύ (σελ. 5–7): Helmert 7 παραμέτρων (εξ. 1) → φ,λ ΕΓΣΑ87 → TM87 → + δE, δN.
 *     Τα δE, δN διαβάζονται στη θέση TM07 των ΑΡΧΙΚΩΝ φ,λ HTRS07 (παρατήρηση 5), όχι μετά τον Helmert.
 *   Αντίστροφο (σελ. 9–11): TM87⁻¹ → Helmert με αντίθετα πρόσημα (εξ. 2) → TM07 → − δE, δN → TM07⁻¹.
 *     Ίδια grids με το ευθύ. Διαβάζονται στη θέση TM07 που προκύπτει από τον αντίστροφο Helmert.
 *   Υψόμετρο: H = h − N, με N από το γεωειδές HEPOS07 στους ίδιους κόμβους TM07 2 km με τα δE, δN.
 *
 * Έλεγχος 24/11/2026: 12 σημεία σε όλη την Ελλάδα απέναντι στο επίσημο HEPOS Transformation Tool,
 *   και τα δύο αριθμητικά παραδείγματα του τεύχους. Βλ. hepos_elegxos/ (test_hepos.js).
 *
 * Έξω από τα grids (εκτός Ελλάδας, Καστελόριζο) οι συναρτήσεις ΠΕΤΑΝΕ σφάλμα με err.code = 'HEPOS_OUTSIDE'.
 * Δεν επιστρέφουν ποτέ σιωπηλά λάθος τιμή. Το παλιό αρχείο επέστρεφε N = 0, π.χ. στη Ρόδο: λάθος 21 m.
 *
 * Εξάρτηση: proj4 (global window.proj4) για την εγκάρσια Mercator.
 *
 * Χρήση:
 *   HEPOS.setGrids(window.HEPOS_GRIDS);              // από το hepos_grids.js
 *   const p = HEPOS.toEGSA87(39.65, 20.85, 620.0);   // lat, lon, h (ελλειψοειδές HTRS07)
 *   // -> { x, y, z, N }   z = ορθομετρικό H (ή h, αν applyZ = false)
 *   const w = HEPOS.toWGS84(p.x, p.y, p.z);          // -> { lat, lon, h }
 */
(function (global) {
  'use strict';

  // TM87 και TM07: ίδιες παράμετροι (λ0 = 24°, k0 = 0.9996, E0 = 500000, GRS80). Διαφέρουν μόνο στο
  // False Northing (0 και −2.000.000 m). Τα grids έχουν min_y = 1.845.619 + 2.000.000, δηλαδή είναι
  // ήδη σε N0 = 0. Έτσι ένας ορισμός κάνει και για τα δύο: η διαφορά τους είναι το datum των φ,λ.
  var GEO_KEY = 'HEPOS_GRS80_LL', GEO_DEF = '+proj=longlat +ellps=GRS80 +no_defs';
  var TM_KEY = 'HEPOS_TM_GRS80', TM_DEF = '+proj=tmerc +lat_0=0 +lon_0=24 +k=0.9996 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m +no_defs';

  var A = 6378137.0, F = 1 / 298.257222101, E2 = F * (2 - F);
  var SEC = Math.PI / 180 / 3600, D2R = Math.PI / 180;
  // Επίσημες παράμετροι HTRS07 → ΕΓΣΑ87 (σελ. 5)
  var TX = 203.437, TY = -73.461, TZ = -243.594;
  var EX = -0.170 * SEC, EY = -0.060 * SEC, EZ = -0.151 * SEC, DS = -0.294e-6;

  var grids = null;

  function proj4lib() {
    var p = global.proj4;
    if (!p) throw new Error("HEPOS: το proj4 δεν είναι φορτωμένο. Φόρτωσε πρώτα το proj4.js.");
    if (!p.defs(GEO_KEY)) p.defs(GEO_KEY, GEO_DEF);
    if (!p.defs(TM_KEY)) p.defs(TM_KEY, TM_DEF);
    return p;
  }

  function hErr(msg, code) { var e = new Error(msg); e.code = code; return e; }

  /* --- Φόρτωση grids --- */
  function setGrids(g) { grids = g; }
  function hasGrids() { return !!grids; }
  function loadGrids(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error("HEPOS: αποτυχία φόρτωσης grids (" + r.status + ")");
      return r.json();
    }).then(function (j) { grids = j; return j; });
  }
  function requireGrids() {
    if (!grids) throw hErr("HEPOS: τα grids ΔΕΝ έχουν φορτωθεί — η μετατροπή θα ήταν ανακριβής (~1 m οριζόντια, ~30 m υψόμετρο). Κάλεσε HEPOS.loadGrids(url) ή HEPOS.setGrids(obj) πρώτα.", 'HEPOS_NO_GRIDS');
    if (!grids.dEast || !grids.dNorth || !grids.geoid07)
      throw hErr("HEPOS: παλιό αρχείο grids (χωρίς γεωειδές HEPOS07). Ανανέωσε τη σελίδα (Ctrl+F5).", 'HEPOS_OLD_GRIDS');
  }

  /* --- Διγραμμική παρεμβολή στους κόμβους (σελ. 5–7). null έξω από το grid. --- */
  function bilinear(grid, x, y) {
    var col = (x - grid.min_x) / grid.dx, row = (y - grid.min_y) / grid.dy;
    if (!(col >= 0 && col <= grid.cols - 1 && row >= 0 && row <= grid.rows - 1)) return null;
    var c0 = Math.min(Math.floor(col), grid.cols - 2), r0 = Math.min(Math.floor(row), grid.rows - 2);
    var tx = col - c0, ty = row - r0;
    var v00 = grid.data[r0][c0], v10 = grid.data[r0][c0 + 1];
    var v01 = grid.data[r0 + 1][c0], v11 = grid.data[r0 + 1][c0 + 1];
    return v00 * (1 - tx) * (1 - ty) + v10 * tx * (1 - ty) + v01 * (1 - tx) * ty + v11 * tx * ty;
  }
  function outside(what, a, b) {
    return hErr("HEPOS: το σημείο (" + what + " " + a + ", " + b + ") είναι έξω από τα grids HEPOS " +
      "(καλύπτουν την Ελλάδα χωρίς το Καστελόριζο). Δεν μετασχηματίζεται.", 'HEPOS_OUTSIDE');
  }
  // δE, δN (m) στη θέση TM07 t = [E, N + 2.000.000]
  function shifts(t, what, a, b) {
    var dE = bilinear(grids.dEast, t[0], t[1]), dN = bilinear(grids.dNorth, t[0], t[1]);
    if (dE === null || dN === null) throw outside(what, a, b);
    return [dE, dN];
  }
  function geoidAt(t, what, a, b) {
    var N = bilinear(grids.geoid07, t[0], t[1]);
    if (N === null) throw outside(what, a, b);
    return N;
  }

  /* --- GRS80: γεωδαιτικές ⇄ καρτεσιανές --- */
  function geo2cart(latDeg, lonDeg, h) {
    var lat = latDeg * D2R, lon = lonDeg * D2R, s = Math.sin(lat), c = Math.cos(lat);
    var N = A / Math.sqrt(1 - E2 * s * s);
    return [(N + h) * c * Math.cos(lon), (N + h) * c * Math.sin(lon), (N * (1 - E2) + h) * s];
  }
  function cart2geo(v) {
    var X = v[0], Y = v[1], Z = v[2], p = Math.sqrt(X * X + Y * Y);
    var lat = Math.atan2(Z, p * (1 - E2)), N = A, h = 0;
    for (var i = 0; i < 10; i++) {
      var s = Math.sin(lat);
      N = A / Math.sqrt(1 - E2 * s * s);
      h = p / Math.cos(lat) - N;
      var nl = Math.atan2(Z, p * (1 - E2 * N / (N + h)));
      if (Math.abs(nl - lat) < 1e-14) { lat = nl; break; }
      lat = nl;
    }
    return { lat: lat / D2R, lon: Math.atan2(Y, X) / D2R, h: h };
  }

  /* --- Helmert, ακριβώς η εξ. (1). sign = −1: εξ. (2), οι παράμετροι με αντίθετο πρόσημο. --- */
  function helmert(v, sign) {
    var X = v[0], Y = v[1], Z = v[2];
    var tx = sign * TX, ty = sign * TY, tz = sign * TZ;
    var ex = sign * EX, ey = sign * EY, ez = sign * EZ, ds = sign * DS;
    return [X + tx + ds * X + ez * Y - ey * Z,
            Y + ty - ez * X + ds * Y + ex * Z,
            Z + tz + ey * X - ex * Y + ds * Z];
  }

  /* --- Ευθύ, βήματα 1–5. Επιστρέφει και τη θέση TM07 της ανάγνωσης (για το γεωειδές). --- */
  function forwardEN(lat, lon, h) {
    var p = proj4lib();
    var g = cart2geo(helmert(geo2cart(lat, lon, h), 1));          // βήματα 1–2
    var tm87 = p(GEO_KEY, TM_KEY, [g.lon, g.lat]);                  // βήμα 3
    var t07 = p(GEO_KEY, TM_KEY, [lon, lat]);                       // παρατήρηση 5
    var d = shifts(t07, 'φ,λ', lat, lon);                           // βήμα 4
    return { x: tm87[0] + d[0], y: tm87[1] + d[1], t07: t07, hEgsa: g.h };   // βήμα 5
  }

  /* --- Αντίστροφο, βήματα 1–8. hE = γεωμετρικό υψόμετρο ΕΓΣΑ87. --- */
  function inverseLL(x, y, hE) {
    var p = proj4lib();
    var ll = p(TM_KEY, GEO_KEY, [x, y]);                            // βήμα 1
    var g = cart2geo(helmert(geo2cart(ll[1], ll[0], hE), -1));      // βήματα 2–4
    var t = p(GEO_KEY, TM_KEY, [g.lon, g.lat]);                     // βήμα 5
    var d = shifts(t, 'E,N', x, y);                                 // βήμα 6
    var t07 = [t[0] - d[0], t[1] - d[1]];                           // βήμα 7
    var r = p(TM_KEY, GEO_KEY, t07);                                // βήμα 8
    return { lat: r[1], lon: r[0], t07: t07 };
  }

  /* --- HTRS07 (WGS84) → ΕΓΣΑ87 ---
   * h: ελλειψοειδές υψόμετρο HTRS07. applyZ (προεπιλογή true): z = h − N (ορθομετρικό), αλλιώς z = h. */
  function toEGSA87(lat, lon, h, applyZ) {
    if (applyZ === undefined) applyZ = true;
    requireGrids();
    var f = forwardEN(lat, lon, h);
    var N = geoidAt(f.t07, 'φ,λ', lat, lon);
    return { x: f.x, y: f.y, z: applyZ ? (h - N) : h, N: N };
  }

  /* --- ΕΓΣΑ87 → HTRS07 (WGS84) ---
   * includeGeoid (προεπιλογή true): το z είναι ορθομετρικό και h = z + N, αλλιώς h = z.
   * Το βήμα 2 θέλει το γεωμετρικό υψόμετρο ΕΓΣΑ87. Λάθος 200 m σε αυτό δίνει 1–2 cm στη θέση (σελ. 11),
   * άρα 2 περάσματα: πρώτα με h ≈ z, μετά με το h ΕΓΣΑ87 που αντιστοιχεί στο h HTRS07 (ευθύς Helmert).
   * Έτσι το πήγαινε-έλα ευθύ → αντίστροφο κλείνει σε < 0,5 mm. */
  function toWGS84(x, y, z, includeGeoid) {
    if (includeGeoid === undefined) includeGeoid = true;
    requireGrids();
    var r = inverseLL(x, y, z);
    var h = includeGeoid ? z + geoidAt(r.t07, 'E,N', x, y) : z;
    var hE = cart2geo(helmert(geo2cart(r.lat, r.lon, h), 1)).h;
    r = inverseLL(x, y, hE);
    if (includeGeoid) h = z + geoidAt(r.t07, 'E,N', x, y);
    return { lat: r.lat, lon: r.lon, h: h };
  }

  /* --- N του HEPOS07 σε φ,λ HTRS07 (πετά σφάλμα έξω από την κάλυψη) --- */
  function geoidN(lat, lon) {
    requireGrids();
    return geoidAt(proj4lib()(GEO_KEY, TM_KEY, [lon, lat]), 'φ,λ', lat, lon);
  }

  /* --- Καλύπτεται το φ,λ HTRS07 από τα grids; --- */
  function covers(lat, lon) {
    if (!grids || !grids.dEast) return false;
    var t = proj4lib()(GEO_KEY, TM_KEY, [lon, lat]);
    return bilinear(grids.dEast, t[0], t[1]) !== null;
  }

  var API = {
    loadGrids: loadGrids,
    setGrids: setGrids,
    hasGrids: hasGrids,
    toEGSA87: toEGSA87,
    toWGS84: toWGS84,
    geoidN: geoidN,
    covers: covers
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else global.HEPOS = API;

})(typeof window !== 'undefined' ? window : this);
