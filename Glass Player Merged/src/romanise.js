// Turns Punjabi (Gurmukhi) and Hindi (Devanagari) script into casual romanised text,
// the way lyrics are usually written out: "ਸਾਡੇ ਇਸ਼ਕ ਨੂੰ" -> "saade ishq nu".
// Latin text (English songs) is left exactly as it is.
// Shared by the Glass Player app and the Spicetify bridge.
(function (root) {
  const C = {}; // consonants
  const V = {}; // independent vowels
  const M = {}; // vowel signs (matras)
  const add = (t, s) => s.split(" ").forEach((p) => { const [k, v] = p.split("="); t[k] = v; });

  // ---- Gurmukhi ----
  add(C, "ਕ=k ਖ=kh ਗ=g ਘ=gh ਙ=ng ਚ=ch ਛ=chh ਜ=j ਝ=jh ਞ=nj ਟ=t ਠ=th ਡ=d ਢ=dh ਣ=n ਤ=t ਥ=th ਦ=d ਧ=dh ਨ=n ਪ=p ਫ=ph ਬ=b ਭ=bh ਮ=m ਯ=y ਰ=r ਲ=l ਵ=v ੜ=d ਸ=s ਹ=h ਸ਼=sh ਖ਼=kh ਗ਼=gh ਜ਼=z ਫ਼=f ਲ਼=l");
  add(V, "ਅ=a ਆ=aa ਇ=i ਈ=ee ਉ=u ਊ=oo ਏ=e ਐ=ai ਓ=o ਔ=au");
  add(M, "ਾ=aa ਿ=i ੀ=ee ੁ=u ੂ=oo ੇ=e ੈ=ai ੋ=o ੌ=au");
  // ---- Devanagari ----
  add(C, "क=k ख=kh ग=g घ=gh ङ=n च=ch छ=chh ज=j झ=jh ञ=n ट=t ठ=th ड=d ढ=dh ण=n त=t थ=th द=d ध=dh न=n प=p फ=ph ब=b भ=bh म=m य=y र=r ल=l ळ=l व=v श=sh ष=sh स=s ह=h क़=q ख़=kh ग़=gh ज़=z फ़=f ड़=d ढ़=rh य़=y");
  add(V, "अ=a आ=aa इ=i ई=ee उ=u ऊ=oo ऋ=ri ए=e ऐ=ai ओ=o औ=au ऑ=o");
  add(M, "ा=aa ि=i ी=ee ु=u ू=oo ृ=ri े=e ै=ai ो=o ौ=au ॉ=o ॅ=e");

  const VIRAMA = new Set(["੍", "्"]);
  const NASAL = new Set(["ੰ", "ਂ", "ं", "ँ"]);
  const ADDAK = "ੱ";
  const NUKTA = new Set(["਼", "़"]);
  const SKIP = new Set(["ੲ", "ੳ", "ੑ", "ੵ", "ॽ", "ऽ"]);
  const VISARGA = new Set(["ः", "ਃ"]);
  const SCRIPT = /[ऀ-ॿ਀-੿]/;
  const LABIAL = /^(p|ph|b|bh|m)/;

  // Split a word into syllables: {c: consonant sound or "", v: vowel sound or null (= inherent a), n: nasal, gem: doubled}
  function syllables(word) {
    const out = [];
    const chars = [...word.normalize("NFD")];
    let gem = false;
    for (let i = 0; i < chars.length; i++) {
      let ch = chars[i];
      if (NUKTA.has(chars[i + 1])) {
        ch += chars[i + 1];
        i++;
      }
      const last = out[out.length - 1];
      if (C[ch] !== undefined) {
        out.push({ c: C[ch], v: null, n: false, gem, half: false });
        gem = false;
      } else if (V[ch] !== undefined) {
        out.push({ c: "", v: V[ch], n: false, gem: false, half: false });
      } else if (M[ch] !== undefined && last) {
        last.v = M[ch];
      } else if (VIRAMA.has(ch) && last) {
        last.half = true;
      } else if (NASAL.has(ch) && last) {
        last.n = true;
      } else if (ch === ADDAK) {
        gem = true;
      } else if (VISARGA.has(ch) && last) {
        last.c += last.v === null ? "a" : "";
        last.v = (last.v || "") + "h";
      } else if (!SKIP.has(ch)) {
        out.push({ raw: ch });
      }
    }
    return out;
  }

  function romaniseWord(word) {
    const s = syllables(word);
    // Inherent "a": dropped at the end of a word, and in the middle when a vowel comes
    // before it and another full syllable after it (ਦਰਜਾ -> darja, not darajaa).
    for (let i = 0; i < s.length; i++) {
      const x = s[i];
      if (x.raw || x.v !== null || x.half || !x.c) continue;
      const isLast = i === s.length - 1;
      const prev = s[i - 1];
      const next = s[i + 1];
      if (isLast) x.v = ""; // also a lone letter like 'ਚ -> 'ch
      else if (prev && !prev.raw && next && !next.raw && next.c && (next.v !== null || i + 1 === s.length - 1)) {
        const prevHasVowel = prev.v !== "" && !prev.half;
        const nextIsLastBare = i + 1 === s.length - 1 && next.v === null;
        x.v = prevHasVowel && !nextIsLastBare ? "" : "a";
      } else x.v = "a";
    }
    // Punjabi "ahi" is said "eh": ਪਹਿਲੀ -> pehli, ਕਹਿੰਦੇ -> kehnde, ਰਹਿ -> reh
    for (let i = 0; i + 1 < s.length; i++) {
      const x = s[i];
      const h = s[i + 1];
      if (!x.raw && !h.raw && x.c && x.v === "a" && h.c === "h" && h.v === "i") {
        x.v = "e";
        h.v = "";
      }
    }
    let out = "";
    s.forEach((x, i) => {
      if (x.raw) {
        out += x.raw;
        return;
      }
      let c = x.c;
      let v = x.v || "";
      const prev = s[i - 1];
      const isLast = i === s.length - 1;
      if (x.gem && c) c = c[0] + c;
      // A long ee right before a vowel letter is written short: ਕੁੜੀਆਂ -> kudiyaan
      const next = s[i + 1];
      if (v === "ee" && next && !next.raw && !next.c) v = "i";
      // Vowel letters right after another vowel: ਕੋਈ -> koi, ਕੁੜੀਆਂ -> kudiyaan
      if (!c && prev && !prev.raw && (prev.v || "").length) {
        if (/i|ee$/.test(prev.v) && /^(aa|a|e|o)/.test(v)) c = "y";
        if (v === "ee") v = "i";
        if (v === "oo") v = "u";
      }
      // Casual endings: a long final i/aa/oo is written short (ਤੇਰੀ -> teri, ਤੇਰਾ -> tera, ਨੂੰ -> nu)
      if (isLast && !x.n) {
        if (v === "ee") v = "i";
        else if (v === "aa") v = "a";
        else if (v === "oo") v = "u";
      }
      if (isLast && x.n && v === "ee") v = "i";
      if (isLast && x.n && v === "oo") v = "u";
      out += c + v;
      if (x.n) {
        const nextC = next && !next.raw ? next.c : "";
        // ਨੂੰ at the end is spoken "nu", ਮੈਂ -> main, ਤੂੰ -> tu
        if (!(isLast && /^(n|t)$/.test(c) && v === "u")) out += LABIAL.test(nextC) ? "m" : "n";
      }
    });
    return out;
  }

  function romanise(text) {
    if (!text || !SCRIPT.test(text)) return text;
    let res = text.replace(/[ऀ-ॿ਀-੿]+/g, (w) => romaniseWord(w)).replace(/[।॥]/g, ".");
    // Capitalise the start of the line like normal lyrics.
    return res.replace(/^(\s*['"(]?)([a-z])/, (m, a, b) => a + b.toUpperCase());
  }

  function hasScript(text) {
    return SCRIPT.test(text || "");
  }

  const api = { romanise, hasScript };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.GlassRomanise = api;
})(typeof window !== "undefined" ? window : globalThis);
