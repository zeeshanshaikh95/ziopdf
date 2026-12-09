/* ZioPDF v1.0 — real password protection.
 * R4 AES-128 Standard Security Handler (PDF 32000-1:2008, section 7.6),
 * implemented locally in this file. No server, no WASM, no native code,
 * no network: MD5 and RC4 are small plain-JS functions below, and the
 * AES-128 itself uses the browser's own WebCrypto (crypto.subtle).
 *
 * Why this way: pdf-lib cannot encrypt a PDF. MuPDF WASM and qpdf WASM
 * can encrypt, but WebAssembly is switched off in Manifest V3 extension
 * pages unless 'wasm-unsafe-eval' is added to the manifest CSP — and the
 * manifest must not be changed for this. So the encryption is done in
 * plain JS instead, on top of pdf-lib output.
 *
 * How it works: the tool loads the file with pdf-lib and saves it with
 * useObjectStreams:false (plain cross-reference table, no object
 * streams). This file then walks that plain PDF, builds the encryption
 * dictionary (O/U/P/ID), and encrypts every string and every stream
 * with its own per-object AES-128 key, then writes a fresh
 * cross-reference table and trailer. The file it writes opens in
 * Chrome's built-in viewer, Adobe Reader and PDF.js with the password,
 * and refuses a wrong password.
 *
 * Limits: only plain cross-reference tables are read (that is what
 * pdf-lib writes with useObjectStreams:false). A PDF with compressed
 * object streams or a cross-reference stream is refused with a clear
 * error instead of a broken file. The password is read as Latin-1
 * bytes, as the R4 handler defines; unusual characters may behave
 * differently in other readers.
 *
 * Exposes window.ZioPDFEncrypt = { encryptPdf, isEncrypted }. */
(function () {
  'use strict';

  /* ---------------- small byte helpers ---------------- */

  function concatBytes(parts) {
    var total = 0;
    var i;
    for (i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total);
    var at = 0;
    for (i = 0; i < parts.length; i++) {
      out.set(parts[i], at);
      at += parts[i].length;
    }
    return out;
  }

  function hexOf(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      var h = bytes[i].toString(16);
      out += h.length === 1 ? '0' + h : h;
    }
    return out;
  }

  function unhex(str) {
    var clean = str.replace(/[^0-9a-fA-F]/g, '');
    if (clean.length % 2 === 1) clean += '0';
    var out = new Uint8Array(clean.length / 2);
    for (var i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.substr(i * 2, 2), 16);
    }
    return out;
  }

  /* A JS string to bytes, low byte of each character (PDFDocEncoding). */
  function latin1(str) {
    var out = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xFF;
    return out;
  }

  function randomBytes(n) {
    var out = new Uint8Array(n);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(out);
    } else {
      for (var i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
    }
    return out;
  }

  function padNum(n, width) {
    var s = String(n);
    while (s.length < width) s = '0' + s;
    return s;
  }

  function int32LE(n) {
    var u = n >>> 0;
    return new Uint8Array([u & 0xFF, (u >>> 8) & 0xFF, (u >>> 16) & 0xFF, (u >>> 24) & 0xFF]);
  }

  /* ---------------- MD5 (RFC 1321) ----------------
   * Works on bytes, returns 16 bytes. The K constants are computed
   * from sines at load time, exactly as the RFC defines them. */

  var MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];
  var MD5_K = (function () {
    var k = new Array(64);
    for (var i = 0; i < 64; i++) {
      k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
    }
    return k;
  })();

  function leftRotate(x, c) {
    return ((x << c) | (x >>> (32 - c))) | 0;
  }

  function md5(input) {
    var msgLen = input.length;
    var withPad = msgLen + 1;
    while (withPad % 64 !== 56) withPad++;
    var total = withPad + 8;
    var buf = new Uint8Array(total);
    buf.set(input, 0);
    buf[msgLen] = 0x80;
    var lo = (msgLen << 3) >>> 0;
    var hi = Math.floor(msgLen / 536870912) >>> 0; /* msgLen / 2^29 */
    buf[total - 8] = lo & 0xFF;
    buf[total - 7] = (lo >>> 8) & 0xFF;
    buf[total - 6] = (lo >>> 16) & 0xFF;
    buf[total - 5] = (lo >>> 24) & 0xFF;
    buf[total - 4] = hi & 0xFF;
    buf[total - 3] = (hi >>> 8) & 0xFF;
    buf[total - 2] = (hi >>> 16) & 0xFF;
    buf[total - 1] = (hi >>> 24) & 0xFF;

    var h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476;
    var m = new Array(16);
    for (var off = 0; off < total; off += 64) {
      for (var j = 0; j < 16; j++) {
        var p = off + j * 4;
        m[j] = (buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16) | (buf[p + 3] << 24)) | 0;
      }
      var a = h0, b = h1, c = h2, d = h3;
      for (var i = 0; i < 64; i++) {
        var f, g;
        if (i < 16) {
          f = (b & c) | (~b & d);
          g = i;
        } else if (i < 32) {
          f = (d & b) | (~d & c);
          g = (5 * i + 1) % 16;
        } else if (i < 48) {
          f = b ^ c ^ d;
          g = (3 * i + 5) % 16;
        } else {
          f = c ^ (b | ~d);
          g = (7 * i) % 16;
        }
        var tmp = d;
        d = c;
        c = b;
        b = (b + leftRotate((a + f + MD5_K[i] + m[g]) | 0, MD5_S[i])) | 0;
        a = tmp;
      }
      h0 = (h0 + a) | 0;
      h1 = (h1 + b) | 0;
      h2 = (h2 + c) | 0;
      h3 = (h3 + d) | 0;
    }
    var out = new Uint8Array(16);
    var hs = [h0, h1, h2, h3];
    for (var k = 0; k < 4; k++) {
      out[k * 4] = hs[k] & 0xFF;
      out[k * 4 + 1] = (hs[k] >>> 8) & 0xFF;
      out[k * 4 + 2] = (hs[k] >>> 16) & 0xFF;
      out[k * 4 + 3] = (hs[k] >>> 24) & 0xFF;
    }
    return out;
  }

  /* ---------------- RC4 ----------------
   * Only used to build the O and U values (Algorithms 3 and 5).
   * The document itself is encrypted with AES-128, not RC4. */

  function rc4(key, data) {
    var s = new Uint8Array(256);
    var i, j = 0;
    for (i = 0; i < 256; i++) s[i] = i;
    for (i = 0; i < 256; i++) {
      j = (j + s[i] + key[i % key.length]) & 0xFF;
      var t = s[i];
      s[i] = s[j];
      s[j] = t;
    }
    var out = new Uint8Array(data.length);
    var a = 0, b = 0;
    for (var k = 0; k < data.length; k++) {
      a = (a + 1) & 0xFF;
      var sa = s[a];
      b = (b + sa) & 0xFF;
      var sb = s[b];
      s[a] = sb;
      s[b] = sa;
      out[k] = data[k] ^ s[(sa + sb) & 0xFF];
    }
    return out;
  }

  /* ---------------- Standard Security Handler ---------------- */

  /* The standard 32-byte password padding (PDF 32000-1:2008, 7.6.3.2). */
  var PADDING = new Uint8Array([
    0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
    0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A
  ]);
  var KEY_BYTES = 16; /* 128-bit key */
  /* -4 means every permission bit is set: printing, copying, changing,
   * annotating — the only protection is the open password itself. */
  var PERMISSIONS = -4;

  function padPassword(pwdBytes) {
    var out = new Uint8Array(32);
    var n = Math.min(32, pwdBytes.length);
    out.set(pwdBytes.subarray(0, n), 0);
    out.set(PADDING.subarray(0, 32 - n), n);
    return out;
  }

  function xorKey(key, n) {
    var out = new Uint8Array(key.length);
    for (var i = 0; i < key.length; i++) out[i] = key[i] ^ n;
    return out;
  }

  /* Algorithm 3: the O (owner password) value. */
  function computeO(userPwd, ownerPwd) {
    var digest = md5(padPassword(ownerPwd));
    for (var i = 0; i < 50; i++) digest = md5(digest);
    var key = digest.subarray(0, KEY_BYTES);
    var out = rc4(key, padPassword(userPwd));
    for (var j = 1; j <= 19; j++) out = rc4(xorKey(key, j), out);
    return out;
  }

  /* Algorithm 2: the file encryption key. */
  function computeFileKey(userPwd, oValue, permissions, id0) {
    var digest = md5(concatBytes([padPassword(userPwd), oValue, int32LE(permissions), id0]));
    for (var i = 0; i < 50; i++) digest = md5(digest.subarray(0, KEY_BYTES));
    return digest.subarray(0, KEY_BYTES);
  }

  /* Algorithm 5: the U (user password) value. */
  function computeU(fileKey, id0) {
    var digest = md5(concatBytes([PADDING, id0]));
    var out = rc4(fileKey, digest);
    for (var j = 1; j <= 19; j++) out = rc4(xorKey(fileKey, j), out);
    var u = new Uint8Array(32);
    u.set(out, 0);
    u.set(PADDING.subarray(0, 16), 16);
    return u;
  }

  /* Algorithm 1: the per-object key. AES adds the four 'sAlT' bytes. */
  function objectKey(fileKey, objNum, genNum) {
    var buf = new Uint8Array(fileKey.length + 9);
    buf.set(fileKey, 0);
    var i = fileKey.length;
    buf[i++] = objNum & 0xFF;
    buf[i++] = (objNum >>> 8) & 0xFF;
    buf[i++] = (objNum >>> 16) & 0xFF;
    buf[i++] = genNum & 0xFF;
    buf[i++] = (genNum >>> 8) & 0xFF;
    buf[i++] = 0x73; /* s */
    buf[i++] = 0x41; /* A */
    buf[i++] = 0x6C; /* l */
    buf[i++] = 0x54; /* T */
    var digest = md5(buf.subarray(0, i));
    return digest.subarray(0, Math.min(fileKey.length + 5, 16));
  }

  /* ---------------- AES-128-CBC (WebCrypto) ----------------
   * Output is the 16-byte random IV followed by the ciphertext
   * (PKCS#7 padding is added by WebCrypto). That is the layout every
   * PDF reader expects for an AESV2 string or stream. */

  async function aesEncrypt(key, plain) {
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      throw new Error('This browser cannot lock a PDF: WebCrypto is not available here.');
    }
    var iv = randomBytes(16);
    var cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'AES-CBC' }, false, ['encrypt']);
    var cipher = await crypto.subtle.encrypt({ name: 'AES-CBC', iv: iv }, cryptoKey, plain);
    var out = new Uint8Array(16 + cipher.byteLength);
    out.set(iv, 0);
    out.set(new Uint8Array(cipher), 16);
    return out;
  }

  /* ---------------- Minimal PDF reader ----------------
   * Reads a PDF with a plain cross-reference table (what pdf-lib
   * writes with useObjectStreams:false). Values are kept as small
   * nodes so the writer can put the file back together byte for
   * byte, only with strings and streams encrypted.
   * Node shapes: {t:'num',raw} {t:'name',raw} {t:'str',bytes}
   * {t:'bool',v} {t:'null'} {t:'ref',num,gen} {t:'arr',items}
   * {t:'dict',entries:[[nameRaw, value], ...]} */

  function isWsByte(c) {
    return c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
  }
  function isDelimByte(c) {
    return c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 ||
      c === 123 || c === 125 || c === 47 || c === 37;
  }

  function Parser(bytes) {
    this.b = bytes;
    this.pos = 0;
  }
  Parser.prototype.eof = function () { return this.pos >= this.b.length; };
  Parser.prototype.peek = function () { return this.b[this.pos]; };
  Parser.prototype.startsWith = function (word) {
    for (var i = 0; i < word.length; i++) {
      if (this.b[this.pos + i] !== word.charCodeAt(i)) return false;
    }
    return true;
  };
  Parser.prototype.skipWs = function () {
    while (this.pos < this.b.length) {
      var c = this.b[this.pos];
      if (isWsByte(c)) { this.pos++; continue; }
      if (c === 37) { /* '%' comment: skip to end of line */
        while (this.pos < this.b.length && this.b[this.pos] !== 10 && this.b[this.pos] !== 13) this.pos++;
        continue;
      }
      break;
    }
  };
  Parser.prototype.readWord = function () {
    var start = this.pos;
    while (this.pos < this.b.length) {
      var c = this.b[this.pos];
      if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) { this.pos++; continue; }
      break;
    }
    var out = '';
    for (var i = start; i < this.pos; i++) out += String.fromCharCode(this.b[i]);
    return out;
  };
  Parser.prototype.readNumberToken = function () {
    var start = this.pos;
    while (this.pos < this.b.length) {
      var c = this.b[this.pos];
      if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) { this.pos++; continue; }
      break;
    }
    if (this.pos === start) return null;
    var out = '';
    for (var i = start; i < this.pos; i++) out += String.fromCharCode(this.b[i]);
    return out;
  };

  Parser.prototype.parseValue = function () {
    this.skipWs();
    var c = this.peek();
    if (c === 60) { /* '<' */
      if (this.b[this.pos + 1] === 60) return this.parseDict();
      return this.parseHexString();
    }
    if (c === 40) return this.parseLiteralString(); /* '(' */
    if (c === 91) return this.parseArray(); /* '[' */
    if (c === 47) return this.parseName(); /* '/' */
    if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) return this.parseNumberOrRef();
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      var word = this.readWord();
      if (word === 'true') return { t: 'bool', v: true };
      if (word === 'false') return { t: 'bool', v: false };
      if (word === 'null') return { t: 'null' };
      throw new Error('Unexpected word in PDF: ' + word);
    }
    throw new Error('Cannot read PDF value at byte ' + this.pos);
  };

  Parser.prototype.parseNumberOrRef = function () {
    var first = this.readNumberToken();
    if (first === null) throw new Error('Expected a number at byte ' + this.pos);
    var afterFirst = this.pos;
    this.skipWs();
    var secondStart = this.pos;
    var second = this.readNumberToken();
    if (second !== null) {
      this.skipWs();
      if (this.peek() === 82) { /* 'R' */
        this.pos++;
        return { t: 'ref', num: parseInt(first, 10), gen: parseInt(second, 10) };
      }
    }
    this.pos = afterFirst;
    return { t: 'num', raw: first };
  };

  Parser.prototype.parseName = function () {
    this.pos++; /* '/' */
    var start = this.pos;
    while (this.pos < this.b.length) {
      var c = this.b[this.pos];
      if (isWsByte(c) || isDelimByte(c)) break;
      this.pos++;
    }
    var out = '/';
    for (var i = start; i < this.pos; i++) out += String.fromCharCode(this.b[i]);
    return { t: 'name', raw: out };
  };

  Parser.prototype.parseLiteralString = function () {
    this.pos++; /* '(' */
    var out = [];
    var depth = 1;
    while (this.pos < this.b.length) {
      var c = this.b[this.pos++];
      if (c === 92) { /* backslash escape */
        if (this.pos >= this.b.length) break;
        var e = this.b[this.pos++];
        if (e === 110) out.push(10); /* n */
        else if (e === 114) out.push(13); /* r */
        else if (e === 116) out.push(9); /* t */
        else if (e === 98) out.push(8); /* b */
        else if (e === 102) out.push(12); /* f */
        else if (e === 40) out.push(40); /* ( */
        else if (e === 41) out.push(41); /* ) */
        else if (e === 92) out.push(92); /* \ */
        else if (e === 13) { if (this.b[this.pos] === 10) this.pos++; } /* line continuation */
        else if (e === 10) { /* line continuation */ }
        else if (e >= 48 && e <= 55) { /* octal, up to 3 digits */
          var v = e - 48;
          for (var k = 0; k < 2; k++) {
            var d = this.b[this.pos];
            if (d >= 48 && d <= 55) { v = v * 8 + (d - 48); this.pos++; } else break;
          }
          out.push(v & 0xFF);
        } else out.push(e);
      } else if (c === 40) { depth++; out.push(c); }
      else if (c === 41) {
        depth--;
        if (depth === 0) break;
        out.push(c);
      } else out.push(c);
    }
    return { t: 'str', bytes: new Uint8Array(out) };
  };

  Parser.prototype.parseHexString = function () {
    this.pos++; /* '<' */
    var hex = '';
    while (this.pos < this.b.length) {
      var c = this.b[this.pos++];
      if (c === 62) break; /* '>' */
      if (isWsByte(c)) continue;
      hex += String.fromCharCode(c);
    }
    return { t: 'str', bytes: unhex(hex) };
  };

  Parser.prototype.parseDict = function () {
    this.pos += 2; /* '<<' */
    var entries = [];
    while (true) {
      this.skipWs();
      if (this.b[this.pos] === 62 && this.b[this.pos + 1] === 62) { this.pos += 2; break; }
      if (this.pos >= this.b.length) throw new Error('Dictionary was not closed.');
      var key = this.parseName();
      var value = this.parseValue();
      entries.push([key.raw, value]);
    }
    return { t: 'dict', entries: entries };
  };

  Parser.prototype.parseArray = function () {
    this.pos++; /* '[' */
    var items = [];
    while (true) {
      this.skipWs();
      if (this.peek() === 93) { this.pos++; break; } /* ']' */
      if (this.pos >= this.b.length) throw new Error('Array was not closed.');
      items.push(this.parseValue());
    }
    return { t: 'arr', items: items };
  };

  function dictGet(dict, name) {
    for (var i = 0; i < dict.entries.length; i++) {
      if (dict.entries[i][0] === name) return dict.entries[i][1];
    }
    return null;
  }

  function findFirstObject(bytes) {
    for (var i = 0; i + 8 < bytes.length; i++) {
      var c = bytes[i];
      if (c < 48 || c > 57) continue;
      var j = i;
      while (j < bytes.length && bytes[j] >= 48 && bytes[j] <= 57) j++;
      var numEnd = j;
      while (j < bytes.length && isWsByte(bytes[j])) j++;
      var genStart = j;
      while (j < bytes.length && bytes[j] >= 48 && bytes[j] <= 57) j++;
      if (j === genStart) continue;
      while (j < bytes.length && isWsByte(bytes[j])) j++;
      if (bytes[j] === 111 && bytes[j + 1] === 98 && bytes[j + 2] === 106) { /* 'obj' */
        var num = '';
        for (var k = i; k < numEnd; k++) num += String.fromCharCode(bytes[k]);
        var gen = '';
        for (k = genStart; k < j - 0; k++) { /* gen digits end where whitespace started */
          if (bytes[k] >= 48 && bytes[k] <= 57) gen += String.fromCharCode(bytes[k]);
          else break;
        }
        return { pos: i, end: j + 3, num: parseInt(num, 10), gen: parseInt(gen, 10) };
      }
    }
    return null;
  }

  function parseDocument(bytes) {
    var first = findFirstObject(bytes);
    if (!first) {
      throw new Error('No PDF objects found. This file may use compressed object storage, which locking does not support yet.');
    }
    var header = bytes.slice(0, first.pos);
    var hEnd = header.length;
    while (hEnd > 0 && isWsByte(header[hEnd - 1])) hEnd--;
    header = header.slice(0, hEnd);

    var p = new Parser(bytes);
    p.pos = first.pos;
    var objects = {};
    var maxNum = 0;
    while (true) {
      p.skipWs();
      if (p.eof()) break;
      if (p.startsWith('xref') || p.startsWith('trailer') || p.startsWith('startxref')) break;
      var numTok = p.readNumberToken();
      if (numTok === null) throw new Error('Expected an object number at byte ' + p.pos);
      p.skipWs();
      var genTok = p.readNumberToken();
      if (genTok === null) throw new Error('Expected a generation number at byte ' + p.pos);
      p.skipWs();
      if (p.readWord() !== 'obj') throw new Error('Expected "obj" after object number at byte ' + p.pos);
      var num = parseInt(numTok, 10);
      var gen = parseInt(genTok, 10);
      var value = p.parseValue();
      var stream = null;
      var afterValue = p.pos;
      p.skipWs();
      if (p.startsWith('stream')) {
        if (value.t !== 'dict') throw new Error('Stream without a dictionary on object ' + num);
        var lenNode = dictGet(value, '/Length');
        if (!lenNode || lenNode.t !== 'num') {
          throw new Error('Stream on object ' + num + ' has no plain /Length, which locking does not support yet.');
        }
        var len = parseInt(lenNode.raw, 10);
        p.pos += 6; /* 'stream' */
        if (p.b[p.pos] === 13 && p.b[p.pos + 1] === 10) p.pos += 2;
        else if (p.b[p.pos] === 10 || p.b[p.pos] === 13) p.pos += 1;
        else throw new Error('Expected a line break after "stream" on object ' + num);
        stream = bytes.slice(p.pos, p.pos + len);
        if (stream.length !== len) throw new Error('Stream on object ' + num + ' is cut short.');
        p.pos += len;
        if (p.b[p.pos] === 13 && p.b[p.pos + 1] === 10) p.pos += 2;
        else if (p.b[p.pos] === 10 || p.b[p.pos] === 13) p.pos += 1;
        if (!p.startsWith('endstream')) throw new Error('Expected "endstream" after the stream on object ' + num);
        p.pos += 9;
      } else {
        p.pos = afterValue;
      }
      p.skipWs();
      if (p.readWord() !== 'endobj') throw new Error('Expected "endobj" after object ' + num);
      objects[num] = { num: num, gen: gen, value: value, stream: stream };
      if (num > maxNum) maxNum = num;
    }

    /* Trailer: the last 'trailer' keyword, then its dictionary. */
    var trailerPos = -1;
    for (var i = bytes.length - 8; i >= 0; i--) {
      if (bytes[i] === 116 && bytes[i + 1] === 114 && bytes[i + 2] === 97 && bytes[i + 3] === 105 &&
        bytes[i + 4] === 108 && bytes[i + 5] === 101 && bytes[i + 6] === 114) {
        trailerPos = i + 7;
        break;
      }
    }
    if (trailerPos === -1) throw new Error('Could not find the trailer of this PDF.');
    p.pos = trailerPos;
    var trailer = p.parseValue();
    if (!trailer || trailer.t !== 'dict') throw new Error('The trailer of this PDF is not a dictionary.');
    var root = dictGet(trailer, '/Root');
    if (!root) throw new Error('This PDF has no catalog (/Root), so it cannot be locked.');
    if (root.t === 'ref' && !objects[root.num]) {
      throw new Error('This PDF uses compressed object storage, which locking does not support yet.');
    }
    return {
      header: header,
      objects: objects,
      maxNum: maxNum,
      root: root,
      info: dictGet(trailer, '/Info')
    };
  }

  /* ---------------- Writer ----------------
   * Strings are always written as hex strings (valid everywhere a
   * literal string is, and no escaping can go wrong). Streams keep
   * their filters: encryption is the outermost layer, applied to the
   * bytes exactly as stored. */

  async function serializeValue(node, encStr) {
    switch (node.t) {
      case 'num': return node.raw;
      case 'name': return node.raw;
      case 'bool': return node.v ? 'true' : 'false';
      case 'null': return 'null';
      case 'ref': return node.num + ' ' + node.gen + ' R';
      case 'str': {
        var data = encStr ? await encStr(node.bytes) : node.bytes;
        return '<' + hexOf(data) + '>';
      }
      case 'arr': {
        var parts = [];
        for (var i = 0; i < node.items.length; i++) {
          parts.push(await serializeValue(node.items[i], encStr));
        }
        return '[ ' + parts.join(' ') + ' ]';
      }
      case 'dict': {
        var entries = [];
        for (var j = 0; j < node.entries.length; j++) {
          entries.push(node.entries[j][0] + ' ' + await serializeValue(node.entries[j][1], encStr));
        }
        return '<<\n' + entries.join('\n') + '\n>>';
      }
      default: throw new Error('Cannot write PDF value of type ' + node.t);
    }
  }

  function withLength(dict, newLen) {
    var entries = [];
    var done = false;
    for (var i = 0; i < dict.entries.length; i++) {
      if (dict.entries[i][0] === '/Length') {
        entries.push(['/Length', { t: 'num', raw: String(newLen) }]);
        done = true;
      } else {
        entries.push(dict.entries[i]);
      }
    }
    if (!done) entries.push(['/Length', { t: 'num', raw: String(newLen) }]);
    return { t: 'dict', entries: entries };
  }

  /* ---------------- Public API ---------------- */

  /* Is this file already locked? Looks for the /Encrypt entry in the
   * trailer (the last part of the file). */
  function isEncrypted(bytes) {
    var tail = bytes.subarray(Math.max(0, bytes.length - 16384));
    var text = '';
    for (var i = 0; i < tail.length; i++) text += String.fromCharCode(tail[i]);
    return /\/Encrypt\s+\d/.test(text);
  }

  /* Lock a PDF (plain cross-reference table) with a password.
   * options: { id0 } — a fixed 16-byte file ID, only used by tests so
   * the output is repeatable; normally a fresh random ID is made. */
  async function encryptPdf(bytes, userPassword, ownerPassword, options) {
    if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
    if (typeof userPassword !== 'string' || userPassword.length === 0) {
      throw new Error('Type a password first.');
    }
    if (isEncrypted(bytes)) {
      throw new Error('This file already has a lock.');
    }
    var doc = parseDocument(bytes);
    var ownerPwd = (typeof ownerPassword === 'string' && ownerPassword.length) ? ownerPassword : userPassword;
    var userBytes = latin1(userPassword);
    var ownerBytes = latin1(ownerPwd);

    var id0;
    if (options && options.id0 && options.id0.length === 16) {
      id0 = options.id0;
    } else {
      id0 = md5(concatBytes([randomBytes(32), latin1(String(Date.now()))]));
    }
    var oValue = computeO(userBytes, ownerBytes);
    var fileKey = computeFileKey(userBytes, oValue, PERMISSIONS, id0);
    var uValue = computeU(fileKey, id0);

    var encNum = doc.maxNum + 1;
    var encryptDict = {
      t: 'dict',
      entries: [
        ['/Filter', { t: 'name', raw: '/Standard' }],
        ['/V', { t: 'num', raw: '4' }],
        ['/R', { t: 'num', raw: '4' }],
        ['/Length', { t: 'num', raw: '128' }],
        ['/P', { t: 'num', raw: String(PERMISSIONS) }],
        ['/O', { t: 'str', bytes: oValue }],
        ['/U', { t: 'str', bytes: uValue }],
        ['/CF', {
          t: 'dict',
          entries: [['/StdCF', {
            t: 'dict',
            entries: [
              ['/AuthEvent', { t: 'name', raw: '/DocOpen' }],
              ['/CFM', { t: 'name', raw: '/AESV2' }],
              ['/Length', { t: 'num', raw: '16' }]
            ]
          }]]
        }],
        ['/StrF', { t: 'name', raw: '/StdCF' }],
        ['/StmF', { t: 'name', raw: '/StdCF' }]
      ]
    };

    var chunks = [];
    var pos = 0;
    function pushBytes(b) { chunks.push(b); pos += b.length; }
    function pushStr(s) { pushBytes(latin1(s)); }

    pushBytes(doc.header);
    pushStr('\n');

    var offsets = {};
    var nums = Object.keys(doc.objects).map(function (k) { return Number(k); });
    nums.sort(function (a, b) { return a - b; });
    nums.push(encNum);
    for (var i = 0; i < nums.length; i++) {
      var num = nums[i];
      var obj = doc.objects[num];
      offsets[num] = { off: pos, gen: obj ? obj.gen : 0 };
      if (num === encNum) {
        /* The encryption dictionary itself is never encrypted. */
        pushStr(num + ' 0 obj\n');
        pushStr(await serializeValue(encryptDict, null));
        pushStr('\nendobj\n');
        continue;
      }
      var objKey = objectKey(fileKey, obj.num, obj.gen);
      var encStr = (function (key) {
        return function (plain) { return aesEncrypt(key, plain); };
      })(objKey);
      var dictNode = obj.value;
      var streamOut = null;
      if (obj.stream) {
        streamOut = await aesEncrypt(objKey, obj.stream);
        dictNode = withLength(dictNode, streamOut.length);
      }
      pushStr(obj.num + ' ' + obj.gen + ' obj\n');
      pushStr(await serializeValue(dictNode, encStr));
      if (obj.stream) {
        pushStr('\nstream\n');
        pushBytes(streamOut);
        pushStr('\nendstream');
      }
      pushStr('\nendobj\n');
    }

    var xrefPos = pos;
    var size = encNum + 1;
    var xref = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
    for (var n = 1; n < size; n++) {
      if (offsets[n] !== undefined) {
        xref += padNum(offsets[n].off, 10) + ' ' + padNum(offsets[n].gen, 5) + ' n \n';
      } else {
        xref += '0000000000 65535 f \n';
      }
    }
    pushStr(xref);

    var trailer = 'trailer\n<<\n/Size ' + size + '\n/Root ' + await serializeValue(doc.root, null) + '\n';
    if (doc.info) trailer += '/Info ' + await serializeValue(doc.info, null) + '\n';
    trailer += '/Encrypt ' + encNum + ' 0 R\n';
    trailer += '/ID [<' + hexOf(id0) + '> <' + hexOf(id0) + '>] \n>>\n\nstartxref\n' + xrefPos + '\n%%EOF\n';
    pushStr(trailer);

    return concatBytes(chunks);
  }

  var root = typeof window !== 'undefined' ? window :
    (typeof globalThis !== 'undefined' ? globalThis : this);
  root.ZioPDFEncrypt = {
    encryptPdf: encryptPdf,
    isEncrypted: isEncrypted
  };
})();
