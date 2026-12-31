import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });
var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});
var __esm = (fn, res, err2) => function __init() {
  if (err2) throw err2[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err2 = [e], e;
  }
};
var __commonJS = (cb, mod) => function __require2() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/can-promise.js
var require_can_promise = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/can-promise.js"(exports, module) {
    module.exports = function() {
      return typeof Promise === "function" && Promise.prototype && Promise.prototype.then;
    };
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/utils.js
var require_utils = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/utils.js"(exports) {
    var toSJISFunction;
    var CODEWORDS_COUNT = [
      0,
      // Not used
      26,
      44,
      70,
      100,
      134,
      172,
      196,
      242,
      292,
      346,
      404,
      466,
      532,
      581,
      655,
      733,
      815,
      901,
      991,
      1085,
      1156,
      1258,
      1364,
      1474,
      1588,
      1706,
      1828,
      1921,
      2051,
      2185,
      2323,
      2465,
      2611,
      2761,
      2876,
      3034,
      3196,
      3362,
      3532,
      3706
    ];
    exports.getSymbolSize = /* @__PURE__ */ __name(function getSymbolSize(version) {
      if (!version) throw new Error('"version" cannot be null or undefined');
      if (version < 1 || version > 40) throw new Error('"version" should be in range from 1 to 40');
      return version * 4 + 17;
    }, "getSymbolSize");
    exports.getSymbolTotalCodewords = /* @__PURE__ */ __name(function getSymbolTotalCodewords(version) {
      return CODEWORDS_COUNT[version];
    }, "getSymbolTotalCodewords");
    exports.getBCHDigit = function(data) {
      let digit = 0;
      while (data !== 0) {
        digit++;
        data >>>= 1;
      }
      return digit;
    };
    exports.setToSJISFunction = /* @__PURE__ */ __name(function setToSJISFunction(f) {
      if (typeof f !== "function") {
        throw new Error('"toSJISFunc" is not a valid function.');
      }
      toSJISFunction = f;
    }, "setToSJISFunction");
    exports.isKanjiModeEnabled = function() {
      return typeof toSJISFunction !== "undefined";
    };
    exports.toSJIS = /* @__PURE__ */ __name(function toSJIS(kanji) {
      return toSJISFunction(kanji);
    }, "toSJIS");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/error-correction-level.js
var require_error_correction_level = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/error-correction-level.js"(exports) {
    exports.L = { bit: 1 };
    exports.M = { bit: 0 };
    exports.Q = { bit: 3 };
    exports.H = { bit: 2 };
    function fromString(string) {
      if (typeof string !== "string") {
        throw new Error("Param is not a string");
      }
      const lcStr = string.toLowerCase();
      switch (lcStr) {
        case "l":
        case "low":
          return exports.L;
        case "m":
        case "medium":
          return exports.M;
        case "q":
        case "quartile":
          return exports.Q;
        case "h":
        case "high":
          return exports.H;
        default:
          throw new Error("Unknown EC Level: " + string);
      }
    }
    __name(fromString, "fromString");
    exports.isValid = /* @__PURE__ */ __name(function isValid(level) {
      return level && typeof level.bit !== "undefined" && level.bit >= 0 && level.bit < 4;
    }, "isValid");
    exports.from = /* @__PURE__ */ __name(function from(value, defaultValue) {
      if (exports.isValid(value)) {
        return value;
      }
      try {
        return fromString(value);
      } catch (e) {
        return defaultValue;
      }
    }, "from");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/bit-buffer.js
var require_bit_buffer = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/bit-buffer.js"(exports, module) {
    function BitBuffer() {
      this.buffer = [];
      this.length = 0;
    }
    __name(BitBuffer, "BitBuffer");
    BitBuffer.prototype = {
      get: /* @__PURE__ */ __name(function(index) {
        const bufIndex = Math.floor(index / 8);
        return (this.buffer[bufIndex] >>> 7 - index % 8 & 1) === 1;
      }, "get"),
      put: /* @__PURE__ */ __name(function(num, length) {
        for (let i = 0; i < length; i++) {
          this.putBit((num >>> length - i - 1 & 1) === 1);
        }
      }, "put"),
      getLengthInBits: /* @__PURE__ */ __name(function() {
        return this.length;
      }, "getLengthInBits"),
      putBit: /* @__PURE__ */ __name(function(bit) {
        const bufIndex = Math.floor(this.length / 8);
        if (this.buffer.length <= bufIndex) {
          this.buffer.push(0);
        }
        if (bit) {
          this.buffer[bufIndex] |= 128 >>> this.length % 8;
        }
        this.length++;
      }, "putBit")
    };
    module.exports = BitBuffer;
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/bit-matrix.js
var require_bit_matrix = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/bit-matrix.js"(exports, module) {
    function BitMatrix(size) {
      if (!size || size < 1) {
        throw new Error("BitMatrix size must be defined and greater than 0");
      }
      this.size = size;
      this.data = new Uint8Array(size * size);
      this.reservedBit = new Uint8Array(size * size);
    }
    __name(BitMatrix, "BitMatrix");
    BitMatrix.prototype.set = function(row, col, value, reserved) {
      const index = row * this.size + col;
      this.data[index] = value;
      if (reserved) this.reservedBit[index] = true;
    };
    BitMatrix.prototype.get = function(row, col) {
      return this.data[row * this.size + col];
    };
    BitMatrix.prototype.xor = function(row, col, value) {
      this.data[row * this.size + col] ^= value;
    };
    BitMatrix.prototype.isReserved = function(row, col) {
      return this.reservedBit[row * this.size + col];
    };
    module.exports = BitMatrix;
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/alignment-pattern.js
var require_alignment_pattern = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/alignment-pattern.js"(exports) {
    var getSymbolSize = require_utils().getSymbolSize;
    exports.getRowColCoords = /* @__PURE__ */ __name(function getRowColCoords(version) {
      if (version === 1) return [];
      const posCount = Math.floor(version / 7) + 2;
      const size = getSymbolSize(version);
      const intervals = size === 145 ? 26 : Math.ceil((size - 13) / (2 * posCount - 2)) * 2;
      const positions = [size - 7];
      for (let i = 1; i < posCount - 1; i++) {
        positions[i] = positions[i - 1] - intervals;
      }
      positions.push(6);
      return positions.reverse();
    }, "getRowColCoords");
    exports.getPositions = /* @__PURE__ */ __name(function getPositions(version) {
      const coords = [];
      const pos = exports.getRowColCoords(version);
      const posLength = pos.length;
      for (let i = 0; i < posLength; i++) {
        for (let j = 0; j < posLength; j++) {
          if (i === 0 && j === 0 || // top-left
          i === 0 && j === posLength - 1 || // bottom-left
          i === posLength - 1 && j === 0) {
            continue;
          }
          coords.push([pos[i], pos[j]]);
        }
      }
      return coords;
    }, "getPositions");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/finder-pattern.js
var require_finder_pattern = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/finder-pattern.js"(exports) {
    var getSymbolSize = require_utils().getSymbolSize;
    var FINDER_PATTERN_SIZE = 7;
    exports.getPositions = /* @__PURE__ */ __name(function getPositions(version) {
      const size = getSymbolSize(version);
      return [
        // top-left
        [0, 0],
        // top-right
        [size - FINDER_PATTERN_SIZE, 0],
        // bottom-left
        [0, size - FINDER_PATTERN_SIZE]
      ];
    }, "getPositions");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/mask-pattern.js
var require_mask_pattern = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/mask-pattern.js"(exports) {
    exports.Patterns = {
      PATTERN000: 0,
      PATTERN001: 1,
      PATTERN010: 2,
      PATTERN011: 3,
      PATTERN100: 4,
      PATTERN101: 5,
      PATTERN110: 6,
      PATTERN111: 7
    };
    var PenaltyScores = {
      N1: 3,
      N2: 3,
      N3: 40,
      N4: 10
    };
    exports.isValid = /* @__PURE__ */ __name(function isValid(mask) {
      return mask != null && mask !== "" && !isNaN(mask) && mask >= 0 && mask <= 7;
    }, "isValid");
    exports.from = /* @__PURE__ */ __name(function from(value) {
      return exports.isValid(value) ? parseInt(value, 10) : void 0;
    }, "from");
    exports.getPenaltyN1 = /* @__PURE__ */ __name(function getPenaltyN1(data) {
      const size = data.size;
      let points = 0;
      let sameCountCol = 0;
      let sameCountRow = 0;
      let lastCol = null;
      let lastRow = null;
      for (let row = 0; row < size; row++) {
        sameCountCol = sameCountRow = 0;
        lastCol = lastRow = null;
        for (let col = 0; col < size; col++) {
          let module2 = data.get(row, col);
          if (module2 === lastCol) {
            sameCountCol++;
          } else {
            if (sameCountCol >= 5) points += PenaltyScores.N1 + (sameCountCol - 5);
            lastCol = module2;
            sameCountCol = 1;
          }
          module2 = data.get(col, row);
          if (module2 === lastRow) {
            sameCountRow++;
          } else {
            if (sameCountRow >= 5) points += PenaltyScores.N1 + (sameCountRow - 5);
            lastRow = module2;
            sameCountRow = 1;
          }
        }
        if (sameCountCol >= 5) points += PenaltyScores.N1 + (sameCountCol - 5);
        if (sameCountRow >= 5) points += PenaltyScores.N1 + (sameCountRow - 5);
      }
      return points;
    }, "getPenaltyN1");
    exports.getPenaltyN2 = /* @__PURE__ */ __name(function getPenaltyN2(data) {
      const size = data.size;
      let points = 0;
      for (let row = 0; row < size - 1; row++) {
        for (let col = 0; col < size - 1; col++) {
          const last = data.get(row, col) + data.get(row, col + 1) + data.get(row + 1, col) + data.get(row + 1, col + 1);
          if (last === 4 || last === 0) points++;
        }
      }
      return points * PenaltyScores.N2;
    }, "getPenaltyN2");
    exports.getPenaltyN3 = /* @__PURE__ */ __name(function getPenaltyN3(data) {
      const size = data.size;
      let points = 0;
      let bitsCol = 0;
      let bitsRow = 0;
      for (let row = 0; row < size; row++) {
        bitsCol = bitsRow = 0;
        for (let col = 0; col < size; col++) {
          bitsCol = bitsCol << 1 & 2047 | data.get(row, col);
          if (col >= 10 && (bitsCol === 1488 || bitsCol === 93)) points++;
          bitsRow = bitsRow << 1 & 2047 | data.get(col, row);
          if (col >= 10 && (bitsRow === 1488 || bitsRow === 93)) points++;
        }
      }
      return points * PenaltyScores.N3;
    }, "getPenaltyN3");
    exports.getPenaltyN4 = /* @__PURE__ */ __name(function getPenaltyN4(data) {
      let darkCount = 0;
      const modulesCount = data.data.length;
      for (let i = 0; i < modulesCount; i++) darkCount += data.data[i];
      const k = Math.abs(Math.ceil(darkCount * 100 / modulesCount / 5) - 10);
      return k * PenaltyScores.N4;
    }, "getPenaltyN4");
    function getMaskAt(maskPattern, i, j) {
      switch (maskPattern) {
        case exports.Patterns.PATTERN000:
          return (i + j) % 2 === 0;
        case exports.Patterns.PATTERN001:
          return i % 2 === 0;
        case exports.Patterns.PATTERN010:
          return j % 3 === 0;
        case exports.Patterns.PATTERN011:
          return (i + j) % 3 === 0;
        case exports.Patterns.PATTERN100:
          return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
        case exports.Patterns.PATTERN101:
          return i * j % 2 + i * j % 3 === 0;
        case exports.Patterns.PATTERN110:
          return (i * j % 2 + i * j % 3) % 2 === 0;
        case exports.Patterns.PATTERN111:
          return (i * j % 3 + (i + j) % 2) % 2 === 0;
        default:
          throw new Error("bad maskPattern:" + maskPattern);
      }
    }
    __name(getMaskAt, "getMaskAt");
    exports.applyMask = /* @__PURE__ */ __name(function applyMask(pattern, data) {
      const size = data.size;
      for (let col = 0; col < size; col++) {
        for (let row = 0; row < size; row++) {
          if (data.isReserved(row, col)) continue;
          data.xor(row, col, getMaskAt(pattern, row, col));
        }
      }
    }, "applyMask");
    exports.getBestMask = /* @__PURE__ */ __name(function getBestMask(data, setupFormatFunc) {
      const numPatterns = Object.keys(exports.Patterns).length;
      let bestPattern = 0;
      let lowerPenalty = Infinity;
      for (let p = 0; p < numPatterns; p++) {
        setupFormatFunc(p);
        exports.applyMask(p, data);
        const penalty = exports.getPenaltyN1(data) + exports.getPenaltyN2(data) + exports.getPenaltyN3(data) + exports.getPenaltyN4(data);
        exports.applyMask(p, data);
        if (penalty < lowerPenalty) {
          lowerPenalty = penalty;
          bestPattern = p;
        }
      }
      return bestPattern;
    }, "getBestMask");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/error-correction-code.js
var require_error_correction_code = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/error-correction-code.js"(exports) {
    var ECLevel = require_error_correction_level();
    var EC_BLOCKS_TABLE = [
      // L  M  Q  H
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      2,
      2,
      1,
      2,
      2,
      4,
      1,
      2,
      4,
      4,
      2,
      4,
      4,
      4,
      2,
      4,
      6,
      5,
      2,
      4,
      6,
      6,
      2,
      5,
      8,
      8,
      4,
      5,
      8,
      8,
      4,
      5,
      8,
      11,
      4,
      8,
      10,
      11,
      4,
      9,
      12,
      16,
      4,
      9,
      16,
      16,
      6,
      10,
      12,
      18,
      6,
      10,
      17,
      16,
      6,
      11,
      16,
      19,
      6,
      13,
      18,
      21,
      7,
      14,
      21,
      25,
      8,
      16,
      20,
      25,
      8,
      17,
      23,
      25,
      9,
      17,
      23,
      34,
      9,
      18,
      25,
      30,
      10,
      20,
      27,
      32,
      12,
      21,
      29,
      35,
      12,
      23,
      34,
      37,
      12,
      25,
      34,
      40,
      13,
      26,
      35,
      42,
      14,
      28,
      38,
      45,
      15,
      29,
      40,
      48,
      16,
      31,
      43,
      51,
      17,
      33,
      45,
      54,
      18,
      35,
      48,
      57,
      19,
      37,
      51,
      60,
      19,
      38,
      53,
      63,
      20,
      40,
      56,
      66,
      21,
      43,
      59,
      70,
      22,
      45,
      62,
      74,
      24,
      47,
      65,
      77,
      25,
      49,
      68,
      81
    ];
    var EC_CODEWORDS_TABLE = [
      // L  M  Q  H
      7,
      10,
      13,
      17,
      10,
      16,
      22,
      28,
      15,
      26,
      36,
      44,
      20,
      36,
      52,
      64,
      26,
      48,
      72,
      88,
      36,
      64,
      96,
      112,
      40,
      72,
      108,
      130,
      48,
      88,
      132,
      156,
      60,
      110,
      160,
      192,
      72,
      130,
      192,
      224,
      80,
      150,
      224,
      264,
      96,
      176,
      260,
      308,
      104,
      198,
      288,
      352,
      120,
      216,
      320,
      384,
      132,
      240,
      360,
      432,
      144,
      280,
      408,
      480,
      168,
      308,
      448,
      532,
      180,
      338,
      504,
      588,
      196,
      364,
      546,
      650,
      224,
      416,
      600,
      700,
      224,
      442,
      644,
      750,
      252,
      476,
      690,
      816,
      270,
      504,
      750,
      900,
      300,
      560,
      810,
      960,
      312,
      588,
      870,
      1050,
      336,
      644,
      952,
      1110,
      360,
      700,
      1020,
      1200,
      390,
      728,
      1050,
      1260,
      420,
      784,
      1140,
      1350,
      450,
      812,
      1200,
      1440,
      480,
      868,
      1290,
      1530,
      510,
      924,
      1350,
      1620,
      540,
      980,
      1440,
      1710,
      570,
      1036,
      1530,
      1800,
      570,
      1064,
      1590,
      1890,
      600,
      1120,
      1680,
      1980,
      630,
      1204,
      1770,
      2100,
      660,
      1260,
      1860,
      2220,
      720,
      1316,
      1950,
      2310,
      750,
      1372,
      2040,
      2430
    ];
    exports.getBlocksCount = /* @__PURE__ */ __name(function getBlocksCount(version, errorCorrectionLevel) {
      switch (errorCorrectionLevel) {
        case ECLevel.L:
          return EC_BLOCKS_TABLE[(version - 1) * 4 + 0];
        case ECLevel.M:
          return EC_BLOCKS_TABLE[(version - 1) * 4 + 1];
        case ECLevel.Q:
          return EC_BLOCKS_TABLE[(version - 1) * 4 + 2];
        case ECLevel.H:
          return EC_BLOCKS_TABLE[(version - 1) * 4 + 3];
        default:
          return void 0;
      }
    }, "getBlocksCount");
    exports.getTotalCodewordsCount = /* @__PURE__ */ __name(function getTotalCodewordsCount(version, errorCorrectionLevel) {
      switch (errorCorrectionLevel) {
        case ECLevel.L:
          return EC_CODEWORDS_TABLE[(version - 1) * 4 + 0];
        case ECLevel.M:
          return EC_CODEWORDS_TABLE[(version - 1) * 4 + 1];
        case ECLevel.Q:
          return EC_CODEWORDS_TABLE[(version - 1) * 4 + 2];
        case ECLevel.H:
          return EC_CODEWORDS_TABLE[(version - 1) * 4 + 3];
        default:
          return void 0;
      }
    }, "getTotalCodewordsCount");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/galois-field.js
var require_galois_field = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/galois-field.js"(exports) {
    var EXP_TABLE = new Uint8Array(512);
    var LOG_TABLE = new Uint8Array(256);
    (/* @__PURE__ */ __name(function initTables() {
      let x = 1;
      for (let i = 0; i < 255; i++) {
        EXP_TABLE[i] = x;
        LOG_TABLE[x] = i;
        x <<= 1;
        if (x & 256) {
          x ^= 285;
        }
      }
      for (let i = 255; i < 512; i++) {
        EXP_TABLE[i] = EXP_TABLE[i - 255];
      }
    }, "initTables"))();
    exports.log = /* @__PURE__ */ __name(function log(n) {
      if (n < 1) throw new Error("log(" + n + ")");
      return LOG_TABLE[n];
    }, "log");
    exports.exp = /* @__PURE__ */ __name(function exp(n) {
      return EXP_TABLE[n];
    }, "exp");
    exports.mul = /* @__PURE__ */ __name(function mul(x, y) {
      if (x === 0 || y === 0) return 0;
      return EXP_TABLE[LOG_TABLE[x] + LOG_TABLE[y]];
    }, "mul");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/polynomial.js
var require_polynomial = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/polynomial.js"(exports) {
    var GF = require_galois_field();
    exports.mul = /* @__PURE__ */ __name(function mul(p1, p2) {
      const coeff = new Uint8Array(p1.length + p2.length - 1);
      for (let i = 0; i < p1.length; i++) {
        for (let j = 0; j < p2.length; j++) {
          coeff[i + j] ^= GF.mul(p1[i], p2[j]);
        }
      }
      return coeff;
    }, "mul");
    exports.mod = /* @__PURE__ */ __name(function mod(divident, divisor) {
      let result = new Uint8Array(divident);
      while (result.length - divisor.length >= 0) {
        const coeff = result[0];
        for (let i = 0; i < divisor.length; i++) {
          result[i] ^= GF.mul(divisor[i], coeff);
        }
        let offset = 0;
        while (offset < result.length && result[offset] === 0) offset++;
        result = result.slice(offset);
      }
      return result;
    }, "mod");
    exports.generateECPolynomial = /* @__PURE__ */ __name(function generateECPolynomial(degree) {
      let poly = new Uint8Array([1]);
      for (let i = 0; i < degree; i++) {
        poly = exports.mul(poly, new Uint8Array([1, GF.exp(i)]));
      }
      return poly;
    }, "generateECPolynomial");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/reed-solomon-encoder.js
var require_reed_solomon_encoder = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/reed-solomon-encoder.js"(exports, module) {
    var Polynomial = require_polynomial();
    function ReedSolomonEncoder(degree) {
      this.genPoly = void 0;
      this.degree = degree;
      if (this.degree) this.initialize(this.degree);
    }
    __name(ReedSolomonEncoder, "ReedSolomonEncoder");
    ReedSolomonEncoder.prototype.initialize = /* @__PURE__ */ __name(function initialize(degree) {
      this.degree = degree;
      this.genPoly = Polynomial.generateECPolynomial(this.degree);
    }, "initialize");
    ReedSolomonEncoder.prototype.encode = /* @__PURE__ */ __name(function encode2(data) {
      if (!this.genPoly) {
        throw new Error("Encoder not initialized");
      }
      const paddedData = new Uint8Array(data.length + this.degree);
      paddedData.set(data);
      const remainder = Polynomial.mod(paddedData, this.genPoly);
      const start = this.degree - remainder.length;
      if (start > 0) {
        const buff = new Uint8Array(this.degree);
        buff.set(remainder, start);
        return buff;
      }
      return remainder;
    }, "encode");
    module.exports = ReedSolomonEncoder;
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/version-check.js
var require_version_check = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/version-check.js"(exports) {
    exports.isValid = /* @__PURE__ */ __name(function isValid(version) {
      return !isNaN(version) && version >= 1 && version <= 40;
    }, "isValid");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/regex.js
var require_regex = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/regex.js"(exports) {
    var numeric = "[0-9]+";
    var alphanumeric = "[A-Z $%*+\\-./:]+";
    var kanji = "(?:[u3000-u303F]|[u3040-u309F]|[u30A0-u30FF]|[uFF00-uFFEF]|[u4E00-u9FAF]|[u2605-u2606]|[u2190-u2195]|u203B|[u2010u2015u2018u2019u2025u2026u201Cu201Du2225u2260]|[u0391-u0451]|[u00A7u00A8u00B1u00B4u00D7u00F7])+";
    kanji = kanji.replace(/u/g, "\\u");
    var byte = "(?:(?![A-Z0-9 $%*+\\-./:]|" + kanji + ")(?:.|[\r\n]))+";
    exports.KANJI = new RegExp(kanji, "g");
    exports.BYTE_KANJI = new RegExp("[^A-Z0-9 $%*+\\-./:]+", "g");
    exports.BYTE = new RegExp(byte, "g");
    exports.NUMERIC = new RegExp(numeric, "g");
    exports.ALPHANUMERIC = new RegExp(alphanumeric, "g");
    var TEST_KANJI = new RegExp("^" + kanji + "$");
    var TEST_NUMERIC = new RegExp("^" + numeric + "$");
    var TEST_ALPHANUMERIC = new RegExp("^[A-Z0-9 $%*+\\-./:]+$");
    exports.testKanji = /* @__PURE__ */ __name(function testKanji(str) {
      return TEST_KANJI.test(str);
    }, "testKanji");
    exports.testNumeric = /* @__PURE__ */ __name(function testNumeric(str) {
      return TEST_NUMERIC.test(str);
    }, "testNumeric");
    exports.testAlphanumeric = /* @__PURE__ */ __name(function testAlphanumeric(str) {
      return TEST_ALPHANUMERIC.test(str);
    }, "testAlphanumeric");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/mode.js
var require_mode = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/mode.js"(exports) {
    var VersionCheck = require_version_check();
    var Regex = require_regex();
    exports.NUMERIC = {
      id: "Numeric",
      bit: 1 << 0,
      ccBits: [10, 12, 14]
    };
    exports.ALPHANUMERIC = {
      id: "Alphanumeric",
      bit: 1 << 1,
      ccBits: [9, 11, 13]
    };
    exports.BYTE = {
      id: "Byte",
      bit: 1 << 2,
      ccBits: [8, 16, 16]
    };
    exports.KANJI = {
      id: "Kanji",
      bit: 1 << 3,
      ccBits: [8, 10, 12]
    };
    exports.MIXED = {
      bit: -1
    };
    exports.getCharCountIndicator = /* @__PURE__ */ __name(function getCharCountIndicator(mode, version) {
      if (!mode.ccBits) throw new Error("Invalid mode: " + mode);
      if (!VersionCheck.isValid(version)) {
        throw new Error("Invalid version: " + version);
      }
      if (version >= 1 && version < 10) return mode.ccBits[0];
      else if (version < 27) return mode.ccBits[1];
      return mode.ccBits[2];
    }, "getCharCountIndicator");
    exports.getBestModeForData = /* @__PURE__ */ __name(function getBestModeForData(dataStr) {
      if (Regex.testNumeric(dataStr)) return exports.NUMERIC;
      else if (Regex.testAlphanumeric(dataStr)) return exports.ALPHANUMERIC;
      else if (Regex.testKanji(dataStr)) return exports.KANJI;
      else return exports.BYTE;
    }, "getBestModeForData");
    exports.toString = /* @__PURE__ */ __name(function toString(mode) {
      if (mode && mode.id) return mode.id;
      throw new Error("Invalid mode");
    }, "toString");
    exports.isValid = /* @__PURE__ */ __name(function isValid(mode) {
      return mode && mode.bit && mode.ccBits;
    }, "isValid");
    function fromString(string) {
      if (typeof string !== "string") {
        throw new Error("Param is not a string");
      }
      const lcStr = string.toLowerCase();
      switch (lcStr) {
        case "numeric":
          return exports.NUMERIC;
        case "alphanumeric":
          return exports.ALPHANUMERIC;
        case "kanji":
          return exports.KANJI;
        case "byte":
          return exports.BYTE;
        default:
          throw new Error("Unknown mode: " + string);
      }
    }
    __name(fromString, "fromString");
    exports.from = /* @__PURE__ */ __name(function from(value, defaultValue) {
      if (exports.isValid(value)) {
        return value;
      }
      try {
        return fromString(value);
      } catch (e) {
        return defaultValue;
      }
    }, "from");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/version.js
var require_version = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/version.js"(exports) {
    var Utils = require_utils();
    var ECCode = require_error_correction_code();
    var ECLevel = require_error_correction_level();
    var Mode = require_mode();
    var VersionCheck = require_version_check();
    var G18 = 1 << 12 | 1 << 11 | 1 << 10 | 1 << 9 | 1 << 8 | 1 << 5 | 1 << 2 | 1 << 0;
    var G18_BCH = Utils.getBCHDigit(G18);
    function getBestVersionForDataLength(mode, length, errorCorrectionLevel) {
      for (let currentVersion = 1; currentVersion <= 40; currentVersion++) {
        if (length <= exports.getCapacity(currentVersion, errorCorrectionLevel, mode)) {
          return currentVersion;
        }
      }
      return void 0;
    }
    __name(getBestVersionForDataLength, "getBestVersionForDataLength");
    function getReservedBitsCount(mode, version) {
      return Mode.getCharCountIndicator(mode, version) + 4;
    }
    __name(getReservedBitsCount, "getReservedBitsCount");
    function getTotalBitsFromDataArray(segments, version) {
      let totalBits = 0;
      segments.forEach(function(data) {
        const reservedBits = getReservedBitsCount(data.mode, version);
        totalBits += reservedBits + data.getBitsLength();
      });
      return totalBits;
    }
    __name(getTotalBitsFromDataArray, "getTotalBitsFromDataArray");
    function getBestVersionForMixedData(segments, errorCorrectionLevel) {
      for (let currentVersion = 1; currentVersion <= 40; currentVersion++) {
        const length = getTotalBitsFromDataArray(segments, currentVersion);
        if (length <= exports.getCapacity(currentVersion, errorCorrectionLevel, Mode.MIXED)) {
          return currentVersion;
        }
      }
      return void 0;
    }
    __name(getBestVersionForMixedData, "getBestVersionForMixedData");
    exports.from = /* @__PURE__ */ __name(function from(value, defaultValue) {
      if (VersionCheck.isValid(value)) {
        return parseInt(value, 10);
      }
      return defaultValue;
    }, "from");
    exports.getCapacity = /* @__PURE__ */ __name(function getCapacity(version, errorCorrectionLevel, mode) {
      if (!VersionCheck.isValid(version)) {
        throw new Error("Invalid QR Code version");
      }
      if (typeof mode === "undefined") mode = Mode.BYTE;
      const totalCodewords = Utils.getSymbolTotalCodewords(version);
      const ecTotalCodewords = ECCode.getTotalCodewordsCount(version, errorCorrectionLevel);
      const dataTotalCodewordsBits = (totalCodewords - ecTotalCodewords) * 8;
      if (mode === Mode.MIXED) return dataTotalCodewordsBits;
      const usableBits = dataTotalCodewordsBits - getReservedBitsCount(mode, version);
      switch (mode) {
        case Mode.NUMERIC:
          return Math.floor(usableBits / 10 * 3);
        case Mode.ALPHANUMERIC:
          return Math.floor(usableBits / 11 * 2);
        case Mode.KANJI:
          return Math.floor(usableBits / 13);
        case Mode.BYTE:
        default:
          return Math.floor(usableBits / 8);
      }
    }, "getCapacity");
    exports.getBestVersionForData = /* @__PURE__ */ __name(function getBestVersionForData(data, errorCorrectionLevel) {
      let seg;
      const ecl = ECLevel.from(errorCorrectionLevel, ECLevel.M);
      if (Array.isArray(data)) {
        if (data.length > 1) {
          return getBestVersionForMixedData(data, ecl);
        }
        if (data.length === 0) {
          return 1;
        }
        seg = data[0];
      } else {
        seg = data;
      }
      return getBestVersionForDataLength(seg.mode, seg.getLength(), ecl);
    }, "getBestVersionForData");
    exports.getEncodedBits = /* @__PURE__ */ __name(function getEncodedBits(version) {
      if (!VersionCheck.isValid(version) || version < 7) {
        throw new Error("Invalid QR Code version");
      }
      let d = version << 12;
      while (Utils.getBCHDigit(d) - G18_BCH >= 0) {
        d ^= G18 << Utils.getBCHDigit(d) - G18_BCH;
      }
      return version << 12 | d;
    }, "getEncodedBits");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/format-info.js
var require_format_info = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/format-info.js"(exports) {
    var Utils = require_utils();
    var G15 = 1 << 10 | 1 << 8 | 1 << 5 | 1 << 4 | 1 << 2 | 1 << 1 | 1 << 0;
    var G15_MASK = 1 << 14 | 1 << 12 | 1 << 10 | 1 << 4 | 1 << 1;
    var G15_BCH = Utils.getBCHDigit(G15);
    exports.getEncodedBits = /* @__PURE__ */ __name(function getEncodedBits(errorCorrectionLevel, mask) {
      const data = errorCorrectionLevel.bit << 3 | mask;
      let d = data << 10;
      while (Utils.getBCHDigit(d) - G15_BCH >= 0) {
        d ^= G15 << Utils.getBCHDigit(d) - G15_BCH;
      }
      return (data << 10 | d) ^ G15_MASK;
    }, "getEncodedBits");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/numeric-data.js
var require_numeric_data = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/numeric-data.js"(exports, module) {
    var Mode = require_mode();
    function NumericData(data) {
      this.mode = Mode.NUMERIC;
      this.data = data.toString();
    }
    __name(NumericData, "NumericData");
    NumericData.getBitsLength = /* @__PURE__ */ __name(function getBitsLength(length) {
      return 10 * Math.floor(length / 3) + (length % 3 ? length % 3 * 3 + 1 : 0);
    }, "getBitsLength");
    NumericData.prototype.getLength = /* @__PURE__ */ __name(function getLength() {
      return this.data.length;
    }, "getLength");
    NumericData.prototype.getBitsLength = /* @__PURE__ */ __name(function getBitsLength() {
      return NumericData.getBitsLength(this.data.length);
    }, "getBitsLength");
    NumericData.prototype.write = /* @__PURE__ */ __name(function write(bitBuffer) {
      let i, group, value;
      for (i = 0; i + 3 <= this.data.length; i += 3) {
        group = this.data.substr(i, 3);
        value = parseInt(group, 10);
        bitBuffer.put(value, 10);
      }
      const remainingNum = this.data.length - i;
      if (remainingNum > 0) {
        group = this.data.substr(i);
        value = parseInt(group, 10);
        bitBuffer.put(value, remainingNum * 3 + 1);
      }
    }, "write");
    module.exports = NumericData;
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/alphanumeric-data.js
var require_alphanumeric_data = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/alphanumeric-data.js"(exports, module) {
    var Mode = require_mode();
    var ALPHA_NUM_CHARS = [
      "0",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "A",
      "B",
      "C",
      "D",
      "E",
      "F",
      "G",
      "H",
      "I",
      "J",
      "K",
      "L",
      "M",
      "N",
      "O",
      "P",
      "Q",
      "R",
      "S",
      "T",
      "U",
      "V",
      "W",
      "X",
      "Y",
      "Z",
      " ",
      "$",
      "%",
      "*",
      "+",
      "-",
      ".",
      "/",
      ":"
    ];
    function AlphanumericData(data) {
      this.mode = Mode.ALPHANUMERIC;
      this.data = data;
    }
    __name(AlphanumericData, "AlphanumericData");
    AlphanumericData.getBitsLength = /* @__PURE__ */ __name(function getBitsLength(length) {
      return 11 * Math.floor(length / 2) + 6 * (length % 2);
    }, "getBitsLength");
    AlphanumericData.prototype.getLength = /* @__PURE__ */ __name(function getLength() {
      return this.data.length;
    }, "getLength");
    AlphanumericData.prototype.getBitsLength = /* @__PURE__ */ __name(function getBitsLength() {
      return AlphanumericData.getBitsLength(this.data.length);
    }, "getBitsLength");
    AlphanumericData.prototype.write = /* @__PURE__ */ __name(function write(bitBuffer) {
      let i;
      for (i = 0; i + 2 <= this.data.length; i += 2) {
        let value = ALPHA_NUM_CHARS.indexOf(this.data[i]) * 45;
        value += ALPHA_NUM_CHARS.indexOf(this.data[i + 1]);
        bitBuffer.put(value, 11);
      }
      if (this.data.length % 2) {
        bitBuffer.put(ALPHA_NUM_CHARS.indexOf(this.data[i]), 6);
      }
    }, "write");
    module.exports = AlphanumericData;
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/byte-data.js
var require_byte_data = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/byte-data.js"(exports, module) {
    var Mode = require_mode();
    function ByteData(data) {
      this.mode = Mode.BYTE;
      if (typeof data === "string") {
        this.data = new TextEncoder().encode(data);
      } else {
        this.data = new Uint8Array(data);
      }
    }
    __name(ByteData, "ByteData");
    ByteData.getBitsLength = /* @__PURE__ */ __name(function getBitsLength(length) {
      return length * 8;
    }, "getBitsLength");
    ByteData.prototype.getLength = /* @__PURE__ */ __name(function getLength() {
      return this.data.length;
    }, "getLength");
    ByteData.prototype.getBitsLength = /* @__PURE__ */ __name(function getBitsLength() {
      return ByteData.getBitsLength(this.data.length);
    }, "getBitsLength");
    ByteData.prototype.write = function(bitBuffer) {
      for (let i = 0, l = this.data.length; i < l; i++) {
        bitBuffer.put(this.data[i], 8);
      }
    };
    module.exports = ByteData;
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/kanji-data.js
var require_kanji_data = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/kanji-data.js"(exports, module) {
    var Mode = require_mode();
    var Utils = require_utils();
    function KanjiData(data) {
      this.mode = Mode.KANJI;
      this.data = data;
    }
    __name(KanjiData, "KanjiData");
    KanjiData.getBitsLength = /* @__PURE__ */ __name(function getBitsLength(length) {
      return length * 13;
    }, "getBitsLength");
    KanjiData.prototype.getLength = /* @__PURE__ */ __name(function getLength() {
      return this.data.length;
    }, "getLength");
    KanjiData.prototype.getBitsLength = /* @__PURE__ */ __name(function getBitsLength() {
      return KanjiData.getBitsLength(this.data.length);
    }, "getBitsLength");
    KanjiData.prototype.write = function(bitBuffer) {
      let i;
      for (i = 0; i < this.data.length; i++) {
        let value = Utils.toSJIS(this.data[i]);
        if (value >= 33088 && value <= 40956) {
          value -= 33088;
        } else if (value >= 57408 && value <= 60351) {
          value -= 49472;
        } else {
          throw new Error(
            "Invalid SJIS character: " + this.data[i] + "\nMake sure your charset is UTF-8"
          );
        }
        value = (value >>> 8 & 255) * 192 + (value & 255);
        bitBuffer.put(value, 13);
      }
    };
    module.exports = KanjiData;
  }
});

// node_modules/.pnpm/dijkstrajs@1.0.3/node_modules/dijkstrajs/dijkstra.js
var require_dijkstra = __commonJS({
  "node_modules/.pnpm/dijkstrajs@1.0.3/node_modules/dijkstrajs/dijkstra.js"(exports, module) {
    "use strict";
    var dijkstra = {
      single_source_shortest_paths: /* @__PURE__ */ __name(function(graph, s, d) {
        var predecessors = {};
        var costs = {};
        costs[s] = 0;
        var open5 = dijkstra.PriorityQueue.make();
        open5.push(s, 0);
        var closest2, u, v, cost_of_s_to_u, adjacent_nodes, cost_of_e, cost_of_s_to_u_plus_cost_of_e, cost_of_s_to_v, first_visit;
        while (!open5.empty()) {
          closest2 = open5.pop();
          u = closest2.value;
          cost_of_s_to_u = closest2.cost;
          adjacent_nodes = graph[u] || {};
          for (v in adjacent_nodes) {
            if (adjacent_nodes.hasOwnProperty(v)) {
              cost_of_e = adjacent_nodes[v];
              cost_of_s_to_u_plus_cost_of_e = cost_of_s_to_u + cost_of_e;
              cost_of_s_to_v = costs[v];
              first_visit = typeof costs[v] === "undefined";
              if (first_visit || cost_of_s_to_v > cost_of_s_to_u_plus_cost_of_e) {
                costs[v] = cost_of_s_to_u_plus_cost_of_e;
                open5.push(v, cost_of_s_to_u_plus_cost_of_e);
                predecessors[v] = u;
              }
            }
          }
        }
        if (typeof d !== "undefined" && typeof costs[d] === "undefined") {
          var msg = ["Could not find a path from ", s, " to ", d, "."].join("");
          throw new Error(msg);
        }
        return predecessors;
      }, "single_source_shortest_paths"),
      extract_shortest_path_from_predecessor_list: /* @__PURE__ */ __name(function(predecessors, d) {
        var nodes = [];
        var u = d;
        var predecessor;
        while (u) {
          nodes.push(u);
          predecessor = predecessors[u];
          u = predecessors[u];
        }
        nodes.reverse();
        return nodes;
      }, "extract_shortest_path_from_predecessor_list"),
      find_path: /* @__PURE__ */ __name(function(graph, s, d) {
        var predecessors = dijkstra.single_source_shortest_paths(graph, s, d);
        return dijkstra.extract_shortest_path_from_predecessor_list(
          predecessors,
          d
        );
      }, "find_path"),
      /**
       * A very naive priority queue implementation.
       */
      PriorityQueue: {
        make: /* @__PURE__ */ __name(function(opts) {
          var T = dijkstra.PriorityQueue, t = {}, key;
          opts = opts || {};
          for (key in T) {
            if (T.hasOwnProperty(key)) {
              t[key] = T[key];
            }
          }
          t.queue = [];
          t.sorter = opts.sorter || T.default_sorter;
          return t;
        }, "make"),
        default_sorter: /* @__PURE__ */ __name(function(a, b) {
          return a.cost - b.cost;
        }, "default_sorter"),
        /**
         * Add a new item to the queue and ensure the highest priority element
         * is at the front of the queue.
         */
        push: /* @__PURE__ */ __name(function(value, cost) {
          var item = { value, cost };
          this.queue.push(item);
          this.queue.sort(this.sorter);
        }, "push"),
        /**
         * Return the highest priority element in the queue.
         */
        pop: /* @__PURE__ */ __name(function() {
          return this.queue.shift();
        }, "pop"),
        empty: /* @__PURE__ */ __name(function() {
          return this.queue.length === 0;
        }, "empty")
      }
    };
    if (typeof module !== "undefined") {
      module.exports = dijkstra;
    }
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/segments.js
var require_segments = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/segments.js"(exports) {
    var Mode = require_mode();
    var NumericData = require_numeric_data();
    var AlphanumericData = require_alphanumeric_data();
    var ByteData = require_byte_data();
    var KanjiData = require_kanji_data();
    var Regex = require_regex();
    var Utils = require_utils();
    var dijkstra = require_dijkstra();
    function getStringByteLength(str) {
      return unescape(encodeURIComponent(str)).length;
    }
    __name(getStringByteLength, "getStringByteLength");
    function getSegments(regex, mode, str) {
      const segments = [];
      let result;
      while ((result = regex.exec(str)) !== null) {
        segments.push({
          data: result[0],
          index: result.index,
          mode,
          length: result[0].length
        });
      }
      return segments;
    }
    __name(getSegments, "getSegments");
    function getSegmentsFromString(dataStr) {
      const numSegs = getSegments(Regex.NUMERIC, Mode.NUMERIC, dataStr);
      const alphaNumSegs = getSegments(Regex.ALPHANUMERIC, Mode.ALPHANUMERIC, dataStr);
      let byteSegs;
      let kanjiSegs;
      if (Utils.isKanjiModeEnabled()) {
        byteSegs = getSegments(Regex.BYTE, Mode.BYTE, dataStr);
        kanjiSegs = getSegments(Regex.KANJI, Mode.KANJI, dataStr);
      } else {
        byteSegs = getSegments(Regex.BYTE_KANJI, Mode.BYTE, dataStr);
        kanjiSegs = [];
      }
      const segs = numSegs.concat(alphaNumSegs, byteSegs, kanjiSegs);
      return segs.sort(function(s1, s2) {
        return s1.index - s2.index;
      }).map(function(obj) {
        return {
          data: obj.data,
          mode: obj.mode,
          length: obj.length
        };
      });
    }
    __name(getSegmentsFromString, "getSegmentsFromString");
    function getSegmentBitsLength(length, mode) {
      switch (mode) {
        case Mode.NUMERIC:
          return NumericData.getBitsLength(length);
        case Mode.ALPHANUMERIC:
          return AlphanumericData.getBitsLength(length);
        case Mode.KANJI:
          return KanjiData.getBitsLength(length);
        case Mode.BYTE:
          return ByteData.getBitsLength(length);
      }
    }
    __name(getSegmentBitsLength, "getSegmentBitsLength");
    function mergeSegments(segs) {
      return segs.reduce(function(acc, curr) {
        const prevSeg = acc.length - 1 >= 0 ? acc[acc.length - 1] : null;
        if (prevSeg && prevSeg.mode === curr.mode) {
          acc[acc.length - 1].data += curr.data;
          return acc;
        }
        acc.push(curr);
        return acc;
      }, []);
    }
    __name(mergeSegments, "mergeSegments");
    function buildNodes(segs) {
      const nodes = [];
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        switch (seg.mode) {
          case Mode.NUMERIC:
            nodes.push([
              seg,
              { data: seg.data, mode: Mode.ALPHANUMERIC, length: seg.length },
              { data: seg.data, mode: Mode.BYTE, length: seg.length }
            ]);
            break;
          case Mode.ALPHANUMERIC:
            nodes.push([
              seg,
              { data: seg.data, mode: Mode.BYTE, length: seg.length }
            ]);
            break;
          case Mode.KANJI:
            nodes.push([
              seg,
              { data: seg.data, mode: Mode.BYTE, length: getStringByteLength(seg.data) }
            ]);
            break;
          case Mode.BYTE:
            nodes.push([
              { data: seg.data, mode: Mode.BYTE, length: getStringByteLength(seg.data) }
            ]);
        }
      }
      return nodes;
    }
    __name(buildNodes, "buildNodes");
    function buildGraph(nodes, version) {
      const table = {};
      const graph = { start: {} };
      let prevNodeIds = ["start"];
      for (let i = 0; i < nodes.length; i++) {
        const nodeGroup = nodes[i];
        const currentNodeIds = [];
        for (let j = 0; j < nodeGroup.length; j++) {
          const node = nodeGroup[j];
          const key = "" + i + j;
          currentNodeIds.push(key);
          table[key] = { node, lastCount: 0 };
          graph[key] = {};
          for (let n = 0; n < prevNodeIds.length; n++) {
            const prevNodeId = prevNodeIds[n];
            if (table[prevNodeId] && table[prevNodeId].node.mode === node.mode) {
              graph[prevNodeId][key] = getSegmentBitsLength(table[prevNodeId].lastCount + node.length, node.mode) - getSegmentBitsLength(table[prevNodeId].lastCount, node.mode);
              table[prevNodeId].lastCount += node.length;
            } else {
              if (table[prevNodeId]) table[prevNodeId].lastCount = node.length;
              graph[prevNodeId][key] = getSegmentBitsLength(node.length, node.mode) + 4 + Mode.getCharCountIndicator(node.mode, version);
            }
          }
        }
        prevNodeIds = currentNodeIds;
      }
      for (let n = 0; n < prevNodeIds.length; n++) {
        graph[prevNodeIds[n]].end = 0;
      }
      return { map: graph, table };
    }
    __name(buildGraph, "buildGraph");
    function buildSingleSegment(data, modesHint) {
      let mode;
      const bestMode = Mode.getBestModeForData(data);
      mode = Mode.from(modesHint, bestMode);
      if (mode !== Mode.BYTE && mode.bit < bestMode.bit) {
        throw new Error('"' + data + '" cannot be encoded with mode ' + Mode.toString(mode) + ".\n Suggested mode is: " + Mode.toString(bestMode));
      }
      if (mode === Mode.KANJI && !Utils.isKanjiModeEnabled()) {
        mode = Mode.BYTE;
      }
      switch (mode) {
        case Mode.NUMERIC:
          return new NumericData(data);
        case Mode.ALPHANUMERIC:
          return new AlphanumericData(data);
        case Mode.KANJI:
          return new KanjiData(data);
        case Mode.BYTE:
          return new ByteData(data);
      }
    }
    __name(buildSingleSegment, "buildSingleSegment");
    exports.fromArray = /* @__PURE__ */ __name(function fromArray(array) {
      return array.reduce(function(acc, seg) {
        if (typeof seg === "string") {
          acc.push(buildSingleSegment(seg, null));
        } else if (seg.data) {
          acc.push(buildSingleSegment(seg.data, seg.mode));
        }
        return acc;
      }, []);
    }, "fromArray");
    exports.fromString = /* @__PURE__ */ __name(function fromString(data, version) {
      const segs = getSegmentsFromString(data, Utils.isKanjiModeEnabled());
      const nodes = buildNodes(segs);
      const graph = buildGraph(nodes, version);
      const path10 = dijkstra.find_path(graph.map, "start", "end");
      const optimizedSegs = [];
      for (let i = 1; i < path10.length - 1; i++) {
        optimizedSegs.push(graph.table[path10[i]].node);
      }
      return exports.fromArray(mergeSegments(optimizedSegs));
    }, "fromString");
    exports.rawSplit = /* @__PURE__ */ __name(function rawSplit(data) {
      return exports.fromArray(
        getSegmentsFromString(data, Utils.isKanjiModeEnabled())
      );
    }, "rawSplit");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/qrcode.js
var require_qrcode = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/core/qrcode.js"(exports) {
    var Utils = require_utils();
    var ECLevel = require_error_correction_level();
    var BitBuffer = require_bit_buffer();
    var BitMatrix = require_bit_matrix();
    var AlignmentPattern = require_alignment_pattern();
    var FinderPattern = require_finder_pattern();
    var MaskPattern = require_mask_pattern();
    var ECCode = require_error_correction_code();
    var ReedSolomonEncoder = require_reed_solomon_encoder();
    var Version = require_version();
    var FormatInfo = require_format_info();
    var Mode = require_mode();
    var Segments = require_segments();
    function setupFinderPattern(matrix, version) {
      const size = matrix.size;
      const pos = FinderPattern.getPositions(version);
      for (let i = 0; i < pos.length; i++) {
        const row = pos[i][0];
        const col = pos[i][1];
        for (let r = -1; r <= 7; r++) {
          if (row + r <= -1 || size <= row + r) continue;
          for (let c = -1; c <= 7; c++) {
            if (col + c <= -1 || size <= col + c) continue;
            if (r >= 0 && r <= 6 && (c === 0 || c === 6) || c >= 0 && c <= 6 && (r === 0 || r === 6) || r >= 2 && r <= 4 && c >= 2 && c <= 4) {
              matrix.set(row + r, col + c, true, true);
            } else {
              matrix.set(row + r, col + c, false, true);
            }
          }
        }
      }
    }
    __name(setupFinderPattern, "setupFinderPattern");
    function setupTimingPattern(matrix) {
      const size = matrix.size;
      for (let r = 8; r < size - 8; r++) {
        const value = r % 2 === 0;
        matrix.set(r, 6, value, true);
        matrix.set(6, r, value, true);
      }
    }
    __name(setupTimingPattern, "setupTimingPattern");
    function setupAlignmentPattern(matrix, version) {
      const pos = AlignmentPattern.getPositions(version);
      for (let i = 0; i < pos.length; i++) {
        const row = pos[i][0];
        const col = pos[i][1];
        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) {
            if (r === -2 || r === 2 || c === -2 || c === 2 || r === 0 && c === 0) {
              matrix.set(row + r, col + c, true, true);
            } else {
              matrix.set(row + r, col + c, false, true);
            }
          }
        }
      }
    }
    __name(setupAlignmentPattern, "setupAlignmentPattern");
    function setupVersionInfo(matrix, version) {
      const size = matrix.size;
      const bits = Version.getEncodedBits(version);
      let row, col, mod;
      for (let i = 0; i < 18; i++) {
        row = Math.floor(i / 3);
        col = i % 3 + size - 8 - 3;
        mod = (bits >> i & 1) === 1;
        matrix.set(row, col, mod, true);
        matrix.set(col, row, mod, true);
      }
    }
    __name(setupVersionInfo, "setupVersionInfo");
    function setupFormatInfo(matrix, errorCorrectionLevel, maskPattern) {
      const size = matrix.size;
      const bits = FormatInfo.getEncodedBits(errorCorrectionLevel, maskPattern);
      let i, mod;
      for (i = 0; i < 15; i++) {
        mod = (bits >> i & 1) === 1;
        if (i < 6) {
          matrix.set(i, 8, mod, true);
        } else if (i < 8) {
          matrix.set(i + 1, 8, mod, true);
        } else {
          matrix.set(size - 15 + i, 8, mod, true);
        }
        if (i < 8) {
          matrix.set(8, size - i - 1, mod, true);
        } else if (i < 9) {
          matrix.set(8, 15 - i - 1 + 1, mod, true);
        } else {
          matrix.set(8, 15 - i - 1, mod, true);
        }
      }
      matrix.set(size - 8, 8, 1, true);
    }
    __name(setupFormatInfo, "setupFormatInfo");
    function setupData(matrix, data) {
      const size = matrix.size;
      let inc = -1;
      let row = size - 1;
      let bitIndex = 7;
      let byteIndex = 0;
      for (let col = size - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        while (true) {
          for (let c = 0; c < 2; c++) {
            if (!matrix.isReserved(row, col - c)) {
              let dark = false;
              if (byteIndex < data.length) {
                dark = (data[byteIndex] >>> bitIndex & 1) === 1;
              }
              matrix.set(row, col - c, dark);
              bitIndex--;
              if (bitIndex === -1) {
                byteIndex++;
                bitIndex = 7;
              }
            }
          }
          row += inc;
          if (row < 0 || size <= row) {
            row -= inc;
            inc = -inc;
            break;
          }
        }
      }
    }
    __name(setupData, "setupData");
    function createData(version, errorCorrectionLevel, segments) {
      const buffer = new BitBuffer();
      segments.forEach(function(data) {
        buffer.put(data.mode.bit, 4);
        buffer.put(data.getLength(), Mode.getCharCountIndicator(data.mode, version));
        data.write(buffer);
      });
      const totalCodewords = Utils.getSymbolTotalCodewords(version);
      const ecTotalCodewords = ECCode.getTotalCodewordsCount(version, errorCorrectionLevel);
      const dataTotalCodewordsBits = (totalCodewords - ecTotalCodewords) * 8;
      if (buffer.getLengthInBits() + 4 <= dataTotalCodewordsBits) {
        buffer.put(0, 4);
      }
      while (buffer.getLengthInBits() % 8 !== 0) {
        buffer.putBit(0);
      }
      const remainingByte = (dataTotalCodewordsBits - buffer.getLengthInBits()) / 8;
      for (let i = 0; i < remainingByte; i++) {
        buffer.put(i % 2 ? 17 : 236, 8);
      }
      return createCodewords(buffer, version, errorCorrectionLevel);
    }
    __name(createData, "createData");
    function createCodewords(bitBuffer, version, errorCorrectionLevel) {
      const totalCodewords = Utils.getSymbolTotalCodewords(version);
      const ecTotalCodewords = ECCode.getTotalCodewordsCount(version, errorCorrectionLevel);
      const dataTotalCodewords = totalCodewords - ecTotalCodewords;
      const ecTotalBlocks = ECCode.getBlocksCount(version, errorCorrectionLevel);
      const blocksInGroup2 = totalCodewords % ecTotalBlocks;
      const blocksInGroup1 = ecTotalBlocks - blocksInGroup2;
      const totalCodewordsInGroup1 = Math.floor(totalCodewords / ecTotalBlocks);
      const dataCodewordsInGroup1 = Math.floor(dataTotalCodewords / ecTotalBlocks);
      const dataCodewordsInGroup2 = dataCodewordsInGroup1 + 1;
      const ecCount = totalCodewordsInGroup1 - dataCodewordsInGroup1;
      const rs = new ReedSolomonEncoder(ecCount);
      let offset = 0;
      const dcData = new Array(ecTotalBlocks);
      const ecData = new Array(ecTotalBlocks);
      let maxDataSize = 0;
      const buffer = new Uint8Array(bitBuffer.buffer);
      for (let b = 0; b < ecTotalBlocks; b++) {
        const dataSize = b < blocksInGroup1 ? dataCodewordsInGroup1 : dataCodewordsInGroup2;
        dcData[b] = buffer.slice(offset, offset + dataSize);
        ecData[b] = rs.encode(dcData[b]);
        offset += dataSize;
        maxDataSize = Math.max(maxDataSize, dataSize);
      }
      const data = new Uint8Array(totalCodewords);
      let index = 0;
      let i, r;
      for (i = 0; i < maxDataSize; i++) {
        for (r = 0; r < ecTotalBlocks; r++) {
          if (i < dcData[r].length) {
            data[index++] = dcData[r][i];
          }
        }
      }
      for (i = 0; i < ecCount; i++) {
        for (r = 0; r < ecTotalBlocks; r++) {
          data[index++] = ecData[r][i];
        }
      }
      return data;
    }
    __name(createCodewords, "createCodewords");
    function createSymbol(data, version, errorCorrectionLevel, maskPattern) {
      let segments;
      if (Array.isArray(data)) {
        segments = Segments.fromArray(data);
      } else if (typeof data === "string") {
        let estimatedVersion = version;
        if (!estimatedVersion) {
          const rawSegments = Segments.rawSplit(data);
          estimatedVersion = Version.getBestVersionForData(rawSegments, errorCorrectionLevel);
        }
        segments = Segments.fromString(data, estimatedVersion || 40);
      } else {
        throw new Error("Invalid data");
      }
      const bestVersion = Version.getBestVersionForData(segments, errorCorrectionLevel);
      if (!bestVersion) {
        throw new Error("The amount of data is too big to be stored in a QR Code");
      }
      if (!version) {
        version = bestVersion;
      } else if (version < bestVersion) {
        throw new Error(
          "\nThe chosen QR Code version cannot contain this amount of data.\nMinimum version required to store current data is: " + bestVersion + ".\n"
        );
      }
      const dataBits = createData(version, errorCorrectionLevel, segments);
      const moduleCount = Utils.getSymbolSize(version);
      const modules = new BitMatrix(moduleCount);
      setupFinderPattern(modules, version);
      setupTimingPattern(modules);
      setupAlignmentPattern(modules, version);
      setupFormatInfo(modules, errorCorrectionLevel, 0);
      if (version >= 7) {
        setupVersionInfo(modules, version);
      }
      setupData(modules, dataBits);
      if (isNaN(maskPattern)) {
        maskPattern = MaskPattern.getBestMask(
          modules,
          setupFormatInfo.bind(null, modules, errorCorrectionLevel)
        );
      }
      MaskPattern.applyMask(maskPattern, modules);
      setupFormatInfo(modules, errorCorrectionLevel, maskPattern);
      return {
        modules,
        version,
        errorCorrectionLevel,
        maskPattern,
        segments
      };
    }
    __name(createSymbol, "createSymbol");
    exports.create = /* @__PURE__ */ __name(function create(data, options) {
      if (typeof data === "undefined" || data === "") {
        throw new Error("No input text");
      }
      let errorCorrectionLevel = ECLevel.M;
      let version;
      let mask;
      if (typeof options !== "undefined") {
        errorCorrectionLevel = ECLevel.from(options.errorCorrectionLevel, ECLevel.M);
        version = Version.from(options.version);
        mask = MaskPattern.from(options.maskPattern);
        if (options.toSJISFunc) {
          Utils.setToSJISFunction(options.toSJISFunc);
        }
      }
      return createSymbol(data, version, errorCorrectionLevel, mask);
    }, "create");
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/chunkstream.js
var require_chunkstream = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/chunkstream.js"(exports, module) {
    "use strict";
    var util = __require("util");
    var Stream = __require("stream");
    var ChunkStream = module.exports = function() {
      Stream.call(this);
      this._buffers = [];
      this._buffered = 0;
      this._reads = [];
      this._paused = false;
      this._encoding = "utf8";
      this.writable = true;
    };
    util.inherits(ChunkStream, Stream);
    ChunkStream.prototype.read = function(length, callback) {
      this._reads.push({
        length: Math.abs(length),
        // if length < 0 then at most this length
        allowLess: length < 0,
        func: callback
      });
      process.nextTick(
        function() {
          this._process();
          if (this._paused && this._reads && this._reads.length > 0) {
            this._paused = false;
            this.emit("drain");
          }
        }.bind(this)
      );
    };
    ChunkStream.prototype.write = function(data, encoding) {
      if (!this.writable) {
        this.emit("error", new Error("Stream not writable"));
        return false;
      }
      let dataBuffer;
      if (Buffer.isBuffer(data)) {
        dataBuffer = data;
      } else {
        dataBuffer = Buffer.from(data, encoding || this._encoding);
      }
      this._buffers.push(dataBuffer);
      this._buffered += dataBuffer.length;
      this._process();
      if (this._reads && this._reads.length === 0) {
        this._paused = true;
      }
      return this.writable && !this._paused;
    };
    ChunkStream.prototype.end = function(data, encoding) {
      if (data) {
        this.write(data, encoding);
      }
      this.writable = false;
      if (!this._buffers) {
        return;
      }
      if (this._buffers.length === 0) {
        this._end();
      } else {
        this._buffers.push(null);
        this._process();
      }
    };
    ChunkStream.prototype.destroySoon = ChunkStream.prototype.end;
    ChunkStream.prototype._end = function() {
      if (this._reads.length > 0) {
        this.emit("error", new Error("Unexpected end of input"));
      }
      this.destroy();
    };
    ChunkStream.prototype.destroy = function() {
      if (!this._buffers) {
        return;
      }
      this.writable = false;
      this._reads = null;
      this._buffers = null;
      this.emit("close");
    };
    ChunkStream.prototype._processReadAllowingLess = function(read) {
      this._reads.shift();
      let smallerBuf = this._buffers[0];
      if (smallerBuf.length > read.length) {
        this._buffered -= read.length;
        this._buffers[0] = smallerBuf.slice(read.length);
        read.func.call(this, smallerBuf.slice(0, read.length));
      } else {
        this._buffered -= smallerBuf.length;
        this._buffers.shift();
        read.func.call(this, smallerBuf);
      }
    };
    ChunkStream.prototype._processRead = function(read) {
      this._reads.shift();
      let pos = 0;
      let count = 0;
      let data = Buffer.alloc(read.length);
      while (pos < read.length) {
        let buf = this._buffers[count++];
        let len = Math.min(buf.length, read.length - pos);
        buf.copy(data, pos, 0, len);
        pos += len;
        if (len !== buf.length) {
          this._buffers[--count] = buf.slice(len);
        }
      }
      if (count > 0) {
        this._buffers.splice(0, count);
      }
      this._buffered -= read.length;
      read.func.call(this, data);
    };
    ChunkStream.prototype._process = function() {
      try {
        while (this._buffered > 0 && this._reads && this._reads.length > 0) {
          let read = this._reads[0];
          if (read.allowLess) {
            this._processReadAllowingLess(read);
          } else if (this._buffered >= read.length) {
            this._processRead(read);
          } else {
            break;
          }
        }
        if (this._buffers && !this.writable) {
          this._end();
        }
      } catch (ex) {
        this.emit("error", ex);
      }
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/interlace.js
var require_interlace = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/interlace.js"(exports) {
    "use strict";
    var imagePasses = [
      {
        // pass 1 - 1px
        x: [0],
        y: [0]
      },
      {
        // pass 2 - 1px
        x: [4],
        y: [0]
      },
      {
        // pass 3 - 2px
        x: [0, 4],
        y: [4]
      },
      {
        // pass 4 - 4px
        x: [2, 6],
        y: [0, 4]
      },
      {
        // pass 5 - 8px
        x: [0, 2, 4, 6],
        y: [2, 6]
      },
      {
        // pass 6 - 16px
        x: [1, 3, 5, 7],
        y: [0, 2, 4, 6]
      },
      {
        // pass 7 - 32px
        x: [0, 1, 2, 3, 4, 5, 6, 7],
        y: [1, 3, 5, 7]
      }
    ];
    exports.getImagePasses = function(width, height) {
      let images = [];
      let xLeftOver = width % 8;
      let yLeftOver = height % 8;
      let xRepeats = (width - xLeftOver) / 8;
      let yRepeats = (height - yLeftOver) / 8;
      for (let i = 0; i < imagePasses.length; i++) {
        let pass = imagePasses[i];
        let passWidth = xRepeats * pass.x.length;
        let passHeight = yRepeats * pass.y.length;
        for (let j = 0; j < pass.x.length; j++) {
          if (pass.x[j] < xLeftOver) {
            passWidth++;
          } else {
            break;
          }
        }
        for (let j = 0; j < pass.y.length; j++) {
          if (pass.y[j] < yLeftOver) {
            passHeight++;
          } else {
            break;
          }
        }
        if (passWidth > 0 && passHeight > 0) {
          images.push({ width: passWidth, height: passHeight, index: i });
        }
      }
      return images;
    };
    exports.getInterlaceIterator = function(width) {
      return function(x, y, pass) {
        let outerXLeftOver = x % imagePasses[pass].x.length;
        let outerX = (x - outerXLeftOver) / imagePasses[pass].x.length * 8 + imagePasses[pass].x[outerXLeftOver];
        let outerYLeftOver = y % imagePasses[pass].y.length;
        let outerY = (y - outerYLeftOver) / imagePasses[pass].y.length * 8 + imagePasses[pass].y[outerYLeftOver];
        return outerX * 4 + outerY * width * 4;
      };
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/paeth-predictor.js
var require_paeth_predictor = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/paeth-predictor.js"(exports, module) {
    "use strict";
    module.exports = /* @__PURE__ */ __name(function paethPredictor(left, above, upLeft) {
      let paeth = left + above - upLeft;
      let pLeft = Math.abs(paeth - left);
      let pAbove = Math.abs(paeth - above);
      let pUpLeft = Math.abs(paeth - upLeft);
      if (pLeft <= pAbove && pLeft <= pUpLeft) {
        return left;
      }
      if (pAbove <= pUpLeft) {
        return above;
      }
      return upLeft;
    }, "paethPredictor");
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/filter-parse.js
var require_filter_parse = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/filter-parse.js"(exports, module) {
    "use strict";
    var interlaceUtils = require_interlace();
    var paethPredictor = require_paeth_predictor();
    function getByteWidth(width, bpp, depth) {
      let byteWidth = width * bpp;
      if (depth !== 8) {
        byteWidth = Math.ceil(byteWidth / (8 / depth));
      }
      return byteWidth;
    }
    __name(getByteWidth, "getByteWidth");
    var Filter = module.exports = function(bitmapInfo, dependencies) {
      let width = bitmapInfo.width;
      let height = bitmapInfo.height;
      let interlace = bitmapInfo.interlace;
      let bpp = bitmapInfo.bpp;
      let depth = bitmapInfo.depth;
      this.read = dependencies.read;
      this.write = dependencies.write;
      this.complete = dependencies.complete;
      this._imageIndex = 0;
      this._images = [];
      if (interlace) {
        let passes = interlaceUtils.getImagePasses(width, height);
        for (let i = 0; i < passes.length; i++) {
          this._images.push({
            byteWidth: getByteWidth(passes[i].width, bpp, depth),
            height: passes[i].height,
            lineIndex: 0
          });
        }
      } else {
        this._images.push({
          byteWidth: getByteWidth(width, bpp, depth),
          height,
          lineIndex: 0
        });
      }
      if (depth === 8) {
        this._xComparison = bpp;
      } else if (depth === 16) {
        this._xComparison = bpp * 2;
      } else {
        this._xComparison = 1;
      }
    };
    Filter.prototype.start = function() {
      this.read(
        this._images[this._imageIndex].byteWidth + 1,
        this._reverseFilterLine.bind(this)
      );
    };
    Filter.prototype._unFilterType1 = function(rawData, unfilteredLine, byteWidth) {
      let xComparison = this._xComparison;
      let xBiggerThan = xComparison - 1;
      for (let x = 0; x < byteWidth; x++) {
        let rawByte = rawData[1 + x];
        let f1Left = x > xBiggerThan ? unfilteredLine[x - xComparison] : 0;
        unfilteredLine[x] = rawByte + f1Left;
      }
    };
    Filter.prototype._unFilterType2 = function(rawData, unfilteredLine, byteWidth) {
      let lastLine = this._lastLine;
      for (let x = 0; x < byteWidth; x++) {
        let rawByte = rawData[1 + x];
        let f2Up = lastLine ? lastLine[x] : 0;
        unfilteredLine[x] = rawByte + f2Up;
      }
    };
    Filter.prototype._unFilterType3 = function(rawData, unfilteredLine, byteWidth) {
      let xComparison = this._xComparison;
      let xBiggerThan = xComparison - 1;
      let lastLine = this._lastLine;
      for (let x = 0; x < byteWidth; x++) {
        let rawByte = rawData[1 + x];
        let f3Up = lastLine ? lastLine[x] : 0;
        let f3Left = x > xBiggerThan ? unfilteredLine[x - xComparison] : 0;
        let f3Add = Math.floor((f3Left + f3Up) / 2);
        unfilteredLine[x] = rawByte + f3Add;
      }
    };
    Filter.prototype._unFilterType4 = function(rawData, unfilteredLine, byteWidth) {
      let xComparison = this._xComparison;
      let xBiggerThan = xComparison - 1;
      let lastLine = this._lastLine;
      for (let x = 0; x < byteWidth; x++) {
        let rawByte = rawData[1 + x];
        let f4Up = lastLine ? lastLine[x] : 0;
        let f4Left = x > xBiggerThan ? unfilteredLine[x - xComparison] : 0;
        let f4UpLeft = x > xBiggerThan && lastLine ? lastLine[x - xComparison] : 0;
        let f4Add = paethPredictor(f4Left, f4Up, f4UpLeft);
        unfilteredLine[x] = rawByte + f4Add;
      }
    };
    Filter.prototype._reverseFilterLine = function(rawData) {
      let filter = rawData[0];
      let unfilteredLine;
      let currentImage = this._images[this._imageIndex];
      let byteWidth = currentImage.byteWidth;
      if (filter === 0) {
        unfilteredLine = rawData.slice(1, byteWidth + 1);
      } else {
        unfilteredLine = Buffer.alloc(byteWidth);
        switch (filter) {
          case 1:
            this._unFilterType1(rawData, unfilteredLine, byteWidth);
            break;
          case 2:
            this._unFilterType2(rawData, unfilteredLine, byteWidth);
            break;
          case 3:
            this._unFilterType3(rawData, unfilteredLine, byteWidth);
            break;
          case 4:
            this._unFilterType4(rawData, unfilteredLine, byteWidth);
            break;
          default:
            throw new Error("Unrecognised filter type - " + filter);
        }
      }
      this.write(unfilteredLine);
      currentImage.lineIndex++;
      if (currentImage.lineIndex >= currentImage.height) {
        this._lastLine = null;
        this._imageIndex++;
        currentImage = this._images[this._imageIndex];
      } else {
        this._lastLine = unfilteredLine;
      }
      if (currentImage) {
        this.read(currentImage.byteWidth + 1, this._reverseFilterLine.bind(this));
      } else {
        this._lastLine = null;
        this.complete();
      }
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/filter-parse-async.js
var require_filter_parse_async = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/filter-parse-async.js"(exports, module) {
    "use strict";
    var util = __require("util");
    var ChunkStream = require_chunkstream();
    var Filter = require_filter_parse();
    var FilterAsync = module.exports = function(bitmapInfo) {
      ChunkStream.call(this);
      let buffers = [];
      let that = this;
      this._filter = new Filter(bitmapInfo, {
        read: this.read.bind(this),
        write: /* @__PURE__ */ __name(function(buffer) {
          buffers.push(buffer);
        }, "write"),
        complete: /* @__PURE__ */ __name(function() {
          that.emit("complete", Buffer.concat(buffers));
        }, "complete")
      });
      this._filter.start();
    };
    util.inherits(FilterAsync, ChunkStream);
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/constants.js
var require_constants = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/constants.js"(exports, module) {
    "use strict";
    module.exports = {
      PNG_SIGNATURE: [137, 80, 78, 71, 13, 10, 26, 10],
      TYPE_IHDR: 1229472850,
      TYPE_IEND: 1229278788,
      TYPE_IDAT: 1229209940,
      TYPE_PLTE: 1347179589,
      TYPE_tRNS: 1951551059,
      // eslint-disable-line camelcase
      TYPE_gAMA: 1732332865,
      // eslint-disable-line camelcase
      // color-type bits
      COLORTYPE_GRAYSCALE: 0,
      COLORTYPE_PALETTE: 1,
      COLORTYPE_COLOR: 2,
      COLORTYPE_ALPHA: 4,
      // e.g. grayscale and alpha
      // color-type combinations
      COLORTYPE_PALETTE_COLOR: 3,
      COLORTYPE_COLOR_ALPHA: 6,
      COLORTYPE_TO_BPP_MAP: {
        0: 1,
        2: 3,
        3: 1,
        4: 2,
        6: 4
      },
      GAMMA_DIVISION: 1e5
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/crc.js
var require_crc = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/crc.js"(exports, module) {
    "use strict";
    var crcTable = [];
    (function() {
      for (let i = 0; i < 256; i++) {
        let currentCrc = i;
        for (let j = 0; j < 8; j++) {
          if (currentCrc & 1) {
            currentCrc = 3988292384 ^ currentCrc >>> 1;
          } else {
            currentCrc = currentCrc >>> 1;
          }
        }
        crcTable[i] = currentCrc;
      }
    })();
    var CrcCalculator = module.exports = function() {
      this._crc = -1;
    };
    CrcCalculator.prototype.write = function(data) {
      for (let i = 0; i < data.length; i++) {
        this._crc = crcTable[(this._crc ^ data[i]) & 255] ^ this._crc >>> 8;
      }
      return true;
    };
    CrcCalculator.prototype.crc32 = function() {
      return this._crc ^ -1;
    };
    CrcCalculator.crc32 = function(buf) {
      let crc = -1;
      for (let i = 0; i < buf.length; i++) {
        crc = crcTable[(crc ^ buf[i]) & 255] ^ crc >>> 8;
      }
      return crc ^ -1;
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/parser.js
var require_parser = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/parser.js"(exports, module) {
    "use strict";
    var constants = require_constants();
    var CrcCalculator = require_crc();
    var Parser = module.exports = function(options, dependencies) {
      this._options = options;
      options.checkCRC = options.checkCRC !== false;
      this._hasIHDR = false;
      this._hasIEND = false;
      this._emittedHeadersFinished = false;
      this._palette = [];
      this._colorType = 0;
      this._chunks = {};
      this._chunks[constants.TYPE_IHDR] = this._handleIHDR.bind(this);
      this._chunks[constants.TYPE_IEND] = this._handleIEND.bind(this);
      this._chunks[constants.TYPE_IDAT] = this._handleIDAT.bind(this);
      this._chunks[constants.TYPE_PLTE] = this._handlePLTE.bind(this);
      this._chunks[constants.TYPE_tRNS] = this._handleTRNS.bind(this);
      this._chunks[constants.TYPE_gAMA] = this._handleGAMA.bind(this);
      this.read = dependencies.read;
      this.error = dependencies.error;
      this.metadata = dependencies.metadata;
      this.gamma = dependencies.gamma;
      this.transColor = dependencies.transColor;
      this.palette = dependencies.palette;
      this.parsed = dependencies.parsed;
      this.inflateData = dependencies.inflateData;
      this.finished = dependencies.finished;
      this.simpleTransparency = dependencies.simpleTransparency;
      this.headersFinished = dependencies.headersFinished || function() {
      };
    };
    Parser.prototype.start = function() {
      this.read(constants.PNG_SIGNATURE.length, this._parseSignature.bind(this));
    };
    Parser.prototype._parseSignature = function(data) {
      let signature = constants.PNG_SIGNATURE;
      for (let i = 0; i < signature.length; i++) {
        if (data[i] !== signature[i]) {
          this.error(new Error("Invalid file signature"));
          return;
        }
      }
      this.read(8, this._parseChunkBegin.bind(this));
    };
    Parser.prototype._parseChunkBegin = function(data) {
      let length = data.readUInt32BE(0);
      let type = data.readUInt32BE(4);
      let name = "";
      for (let i = 4; i < 8; i++) {
        name += String.fromCharCode(data[i]);
      }
      let ancillary = Boolean(data[4] & 32);
      if (!this._hasIHDR && type !== constants.TYPE_IHDR) {
        this.error(new Error("Expected IHDR on beggining"));
        return;
      }
      this._crc = new CrcCalculator();
      this._crc.write(Buffer.from(name));
      if (this._chunks[type]) {
        return this._chunks[type](length);
      }
      if (!ancillary) {
        this.error(new Error("Unsupported critical chunk type " + name));
        return;
      }
      this.read(length + 4, this._skipChunk.bind(this));
    };
    Parser.prototype._skipChunk = function() {
      this.read(8, this._parseChunkBegin.bind(this));
    };
    Parser.prototype._handleChunkEnd = function() {
      this.read(4, this._parseChunkEnd.bind(this));
    };
    Parser.prototype._parseChunkEnd = function(data) {
      let fileCrc = data.readInt32BE(0);
      let calcCrc = this._crc.crc32();
      if (this._options.checkCRC && calcCrc !== fileCrc) {
        this.error(new Error("Crc error - " + fileCrc + " - " + calcCrc));
        return;
      }
      if (!this._hasIEND) {
        this.read(8, this._parseChunkBegin.bind(this));
      }
    };
    Parser.prototype._handleIHDR = function(length) {
      this.read(length, this._parseIHDR.bind(this));
    };
    Parser.prototype._parseIHDR = function(data) {
      this._crc.write(data);
      let width = data.readUInt32BE(0);
      let height = data.readUInt32BE(4);
      let depth = data[8];
      let colorType = data[9];
      let compr = data[10];
      let filter = data[11];
      let interlace = data[12];
      if (depth !== 8 && depth !== 4 && depth !== 2 && depth !== 1 && depth !== 16) {
        this.error(new Error("Unsupported bit depth " + depth));
        return;
      }
      if (!(colorType in constants.COLORTYPE_TO_BPP_MAP)) {
        this.error(new Error("Unsupported color type"));
        return;
      }
      if (compr !== 0) {
        this.error(new Error("Unsupported compression method"));
        return;
      }
      if (filter !== 0) {
        this.error(new Error("Unsupported filter method"));
        return;
      }
      if (interlace !== 0 && interlace !== 1) {
        this.error(new Error("Unsupported interlace method"));
        return;
      }
      this._colorType = colorType;
      let bpp = constants.COLORTYPE_TO_BPP_MAP[this._colorType];
      this._hasIHDR = true;
      this.metadata({
        width,
        height,
        depth,
        interlace: Boolean(interlace),
        palette: Boolean(colorType & constants.COLORTYPE_PALETTE),
        color: Boolean(colorType & constants.COLORTYPE_COLOR),
        alpha: Boolean(colorType & constants.COLORTYPE_ALPHA),
        bpp,
        colorType
      });
      this._handleChunkEnd();
    };
    Parser.prototype._handlePLTE = function(length) {
      this.read(length, this._parsePLTE.bind(this));
    };
    Parser.prototype._parsePLTE = function(data) {
      this._crc.write(data);
      let entries = Math.floor(data.length / 3);
      for (let i = 0; i < entries; i++) {
        this._palette.push([data[i * 3], data[i * 3 + 1], data[i * 3 + 2], 255]);
      }
      this.palette(this._palette);
      this._handleChunkEnd();
    };
    Parser.prototype._handleTRNS = function(length) {
      this.simpleTransparency();
      this.read(length, this._parseTRNS.bind(this));
    };
    Parser.prototype._parseTRNS = function(data) {
      this._crc.write(data);
      if (this._colorType === constants.COLORTYPE_PALETTE_COLOR) {
        if (this._palette.length === 0) {
          this.error(new Error("Transparency chunk must be after palette"));
          return;
        }
        if (data.length > this._palette.length) {
          this.error(new Error("More transparent colors than palette size"));
          return;
        }
        for (let i = 0; i < data.length; i++) {
          this._palette[i][3] = data[i];
        }
        this.palette(this._palette);
      }
      if (this._colorType === constants.COLORTYPE_GRAYSCALE) {
        this.transColor([data.readUInt16BE(0)]);
      }
      if (this._colorType === constants.COLORTYPE_COLOR) {
        this.transColor([
          data.readUInt16BE(0),
          data.readUInt16BE(2),
          data.readUInt16BE(4)
        ]);
      }
      this._handleChunkEnd();
    };
    Parser.prototype._handleGAMA = function(length) {
      this.read(length, this._parseGAMA.bind(this));
    };
    Parser.prototype._parseGAMA = function(data) {
      this._crc.write(data);
      this.gamma(data.readUInt32BE(0) / constants.GAMMA_DIVISION);
      this._handleChunkEnd();
    };
    Parser.prototype._handleIDAT = function(length) {
      if (!this._emittedHeadersFinished) {
        this._emittedHeadersFinished = true;
        this.headersFinished();
      }
      this.read(-length, this._parseIDAT.bind(this, length));
    };
    Parser.prototype._parseIDAT = function(length, data) {
      this._crc.write(data);
      if (this._colorType === constants.COLORTYPE_PALETTE_COLOR && this._palette.length === 0) {
        throw new Error("Expected palette not found");
      }
      this.inflateData(data);
      let leftOverLength = length - data.length;
      if (leftOverLength > 0) {
        this._handleIDAT(leftOverLength);
      } else {
        this._handleChunkEnd();
      }
    };
    Parser.prototype._handleIEND = function(length) {
      this.read(length, this._parseIEND.bind(this));
    };
    Parser.prototype._parseIEND = function(data) {
      this._crc.write(data);
      this._hasIEND = true;
      this._handleChunkEnd();
      if (this.finished) {
        this.finished();
      }
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/bitmapper.js
var require_bitmapper = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/bitmapper.js"(exports) {
    "use strict";
    var interlaceUtils = require_interlace();
    var pixelBppMapper = [
      // 0 - dummy entry
      function() {
      },
      // 1 - L
      // 0: 0, 1: 0, 2: 0, 3: 0xff
      function(pxData, data, pxPos, rawPos) {
        if (rawPos === data.length) {
          throw new Error("Ran out of data");
        }
        let pixel = data[rawPos];
        pxData[pxPos] = pixel;
        pxData[pxPos + 1] = pixel;
        pxData[pxPos + 2] = pixel;
        pxData[pxPos + 3] = 255;
      },
      // 2 - LA
      // 0: 0, 1: 0, 2: 0, 3: 1
      function(pxData, data, pxPos, rawPos) {
        if (rawPos + 1 >= data.length) {
          throw new Error("Ran out of data");
        }
        let pixel = data[rawPos];
        pxData[pxPos] = pixel;
        pxData[pxPos + 1] = pixel;
        pxData[pxPos + 2] = pixel;
        pxData[pxPos + 3] = data[rawPos + 1];
      },
      // 3 - RGB
      // 0: 0, 1: 1, 2: 2, 3: 0xff
      function(pxData, data, pxPos, rawPos) {
        if (rawPos + 2 >= data.length) {
          throw new Error("Ran out of data");
        }
        pxData[pxPos] = data[rawPos];
        pxData[pxPos + 1] = data[rawPos + 1];
        pxData[pxPos + 2] = data[rawPos + 2];
        pxData[pxPos + 3] = 255;
      },
      // 4 - RGBA
      // 0: 0, 1: 1, 2: 2, 3: 3
      function(pxData, data, pxPos, rawPos) {
        if (rawPos + 3 >= data.length) {
          throw new Error("Ran out of data");
        }
        pxData[pxPos] = data[rawPos];
        pxData[pxPos + 1] = data[rawPos + 1];
        pxData[pxPos + 2] = data[rawPos + 2];
        pxData[pxPos + 3] = data[rawPos + 3];
      }
    ];
    var pixelBppCustomMapper = [
      // 0 - dummy entry
      function() {
      },
      // 1 - L
      // 0: 0, 1: 0, 2: 0, 3: 0xff
      function(pxData, pixelData, pxPos, maxBit) {
        let pixel = pixelData[0];
        pxData[pxPos] = pixel;
        pxData[pxPos + 1] = pixel;
        pxData[pxPos + 2] = pixel;
        pxData[pxPos + 3] = maxBit;
      },
      // 2 - LA
      // 0: 0, 1: 0, 2: 0, 3: 1
      function(pxData, pixelData, pxPos) {
        let pixel = pixelData[0];
        pxData[pxPos] = pixel;
        pxData[pxPos + 1] = pixel;
        pxData[pxPos + 2] = pixel;
        pxData[pxPos + 3] = pixelData[1];
      },
      // 3 - RGB
      // 0: 0, 1: 1, 2: 2, 3: 0xff
      function(pxData, pixelData, pxPos, maxBit) {
        pxData[pxPos] = pixelData[0];
        pxData[pxPos + 1] = pixelData[1];
        pxData[pxPos + 2] = pixelData[2];
        pxData[pxPos + 3] = maxBit;
      },
      // 4 - RGBA
      // 0: 0, 1: 1, 2: 2, 3: 3
      function(pxData, pixelData, pxPos) {
        pxData[pxPos] = pixelData[0];
        pxData[pxPos + 1] = pixelData[1];
        pxData[pxPos + 2] = pixelData[2];
        pxData[pxPos + 3] = pixelData[3];
      }
    ];
    function bitRetriever(data, depth) {
      let leftOver = [];
      let i = 0;
      function split() {
        if (i === data.length) {
          throw new Error("Ran out of data");
        }
        let byte = data[i];
        i++;
        let byte8, byte7, byte6, byte5, byte4, byte3, byte2, byte1;
        switch (depth) {
          default:
            throw new Error("unrecognised depth");
          case 16:
            byte2 = data[i];
            i++;
            leftOver.push((byte << 8) + byte2);
            break;
          case 4:
            byte2 = byte & 15;
            byte1 = byte >> 4;
            leftOver.push(byte1, byte2);
            break;
          case 2:
            byte4 = byte & 3;
            byte3 = byte >> 2 & 3;
            byte2 = byte >> 4 & 3;
            byte1 = byte >> 6 & 3;
            leftOver.push(byte1, byte2, byte3, byte4);
            break;
          case 1:
            byte8 = byte & 1;
            byte7 = byte >> 1 & 1;
            byte6 = byte >> 2 & 1;
            byte5 = byte >> 3 & 1;
            byte4 = byte >> 4 & 1;
            byte3 = byte >> 5 & 1;
            byte2 = byte >> 6 & 1;
            byte1 = byte >> 7 & 1;
            leftOver.push(byte1, byte2, byte3, byte4, byte5, byte6, byte7, byte8);
            break;
        }
      }
      __name(split, "split");
      return {
        get: /* @__PURE__ */ __name(function(count) {
          while (leftOver.length < count) {
            split();
          }
          let returner = leftOver.slice(0, count);
          leftOver = leftOver.slice(count);
          return returner;
        }, "get"),
        resetAfterLine: /* @__PURE__ */ __name(function() {
          leftOver.length = 0;
        }, "resetAfterLine"),
        end: /* @__PURE__ */ __name(function() {
          if (i !== data.length) {
            throw new Error("extra data found");
          }
        }, "end")
      };
    }
    __name(bitRetriever, "bitRetriever");
    function mapImage8Bit(image, pxData, getPxPos, bpp, data, rawPos) {
      let imageWidth = image.width;
      let imageHeight = image.height;
      let imagePass = image.index;
      for (let y = 0; y < imageHeight; y++) {
        for (let x = 0; x < imageWidth; x++) {
          let pxPos = getPxPos(x, y, imagePass);
          pixelBppMapper[bpp](pxData, data, pxPos, rawPos);
          rawPos += bpp;
        }
      }
      return rawPos;
    }
    __name(mapImage8Bit, "mapImage8Bit");
    function mapImageCustomBit(image, pxData, getPxPos, bpp, bits, maxBit) {
      let imageWidth = image.width;
      let imageHeight = image.height;
      let imagePass = image.index;
      for (let y = 0; y < imageHeight; y++) {
        for (let x = 0; x < imageWidth; x++) {
          let pixelData = bits.get(bpp);
          let pxPos = getPxPos(x, y, imagePass);
          pixelBppCustomMapper[bpp](pxData, pixelData, pxPos, maxBit);
        }
        bits.resetAfterLine();
      }
    }
    __name(mapImageCustomBit, "mapImageCustomBit");
    exports.dataToBitMap = function(data, bitmapInfo) {
      let width = bitmapInfo.width;
      let height = bitmapInfo.height;
      let depth = bitmapInfo.depth;
      let bpp = bitmapInfo.bpp;
      let interlace = bitmapInfo.interlace;
      let bits;
      if (depth !== 8) {
        bits = bitRetriever(data, depth);
      }
      let pxData;
      if (depth <= 8) {
        pxData = Buffer.alloc(width * height * 4);
      } else {
        pxData = new Uint16Array(width * height * 4);
      }
      let maxBit = Math.pow(2, depth) - 1;
      let rawPos = 0;
      let images;
      let getPxPos;
      if (interlace) {
        images = interlaceUtils.getImagePasses(width, height);
        getPxPos = interlaceUtils.getInterlaceIterator(width, height);
      } else {
        let nonInterlacedPxPos = 0;
        getPxPos = /* @__PURE__ */ __name(function() {
          let returner = nonInterlacedPxPos;
          nonInterlacedPxPos += 4;
          return returner;
        }, "getPxPos");
        images = [{ width, height }];
      }
      for (let imageIndex = 0; imageIndex < images.length; imageIndex++) {
        if (depth === 8) {
          rawPos = mapImage8Bit(
            images[imageIndex],
            pxData,
            getPxPos,
            bpp,
            data,
            rawPos
          );
        } else {
          mapImageCustomBit(
            images[imageIndex],
            pxData,
            getPxPos,
            bpp,
            bits,
            maxBit
          );
        }
      }
      if (depth === 8) {
        if (rawPos !== data.length) {
          throw new Error("extra data found");
        }
      } else {
        bits.end();
      }
      return pxData;
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/format-normaliser.js
var require_format_normaliser = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/format-normaliser.js"(exports, module) {
    "use strict";
    function dePalette(indata, outdata, width, height, palette) {
      let pxPos = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let color = palette[indata[pxPos]];
          if (!color) {
            throw new Error("index " + indata[pxPos] + " not in palette");
          }
          for (let i = 0; i < 4; i++) {
            outdata[pxPos + i] = color[i];
          }
          pxPos += 4;
        }
      }
    }
    __name(dePalette, "dePalette");
    function replaceTransparentColor(indata, outdata, width, height, transColor) {
      let pxPos = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let makeTrans = false;
          if (transColor.length === 1) {
            if (transColor[0] === indata[pxPos]) {
              makeTrans = true;
            }
          } else if (transColor[0] === indata[pxPos] && transColor[1] === indata[pxPos + 1] && transColor[2] === indata[pxPos + 2]) {
            makeTrans = true;
          }
          if (makeTrans) {
            for (let i = 0; i < 4; i++) {
              outdata[pxPos + i] = 0;
            }
          }
          pxPos += 4;
        }
      }
    }
    __name(replaceTransparentColor, "replaceTransparentColor");
    function scaleDepth(indata, outdata, width, height, depth) {
      let maxOutSample = 255;
      let maxInSample = Math.pow(2, depth) - 1;
      let pxPos = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          for (let i = 0; i < 4; i++) {
            outdata[pxPos + i] = Math.floor(
              indata[pxPos + i] * maxOutSample / maxInSample + 0.5
            );
          }
          pxPos += 4;
        }
      }
    }
    __name(scaleDepth, "scaleDepth");
    module.exports = function(indata, imageData) {
      let depth = imageData.depth;
      let width = imageData.width;
      let height = imageData.height;
      let colorType = imageData.colorType;
      let transColor = imageData.transColor;
      let palette = imageData.palette;
      let outdata = indata;
      if (colorType === 3) {
        dePalette(indata, outdata, width, height, palette);
      } else {
        if (transColor) {
          replaceTransparentColor(indata, outdata, width, height, transColor);
        }
        if (depth !== 8) {
          if (depth === 16) {
            outdata = Buffer.alloc(width * height * 4);
          }
          scaleDepth(indata, outdata, width, height, depth);
        }
      }
      return outdata;
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/parser-async.js
var require_parser_async = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/parser-async.js"(exports, module) {
    "use strict";
    var util = __require("util");
    var zlib = __require("zlib");
    var ChunkStream = require_chunkstream();
    var FilterAsync = require_filter_parse_async();
    var Parser = require_parser();
    var bitmapper = require_bitmapper();
    var formatNormaliser = require_format_normaliser();
    var ParserAsync = module.exports = function(options) {
      ChunkStream.call(this);
      this._parser = new Parser(options, {
        read: this.read.bind(this),
        error: this._handleError.bind(this),
        metadata: this._handleMetaData.bind(this),
        gamma: this.emit.bind(this, "gamma"),
        palette: this._handlePalette.bind(this),
        transColor: this._handleTransColor.bind(this),
        finished: this._finished.bind(this),
        inflateData: this._inflateData.bind(this),
        simpleTransparency: this._simpleTransparency.bind(this),
        headersFinished: this._headersFinished.bind(this)
      });
      this._options = options;
      this.writable = true;
      this._parser.start();
    };
    util.inherits(ParserAsync, ChunkStream);
    ParserAsync.prototype._handleError = function(err2) {
      this.emit("error", err2);
      this.writable = false;
      this.destroy();
      if (this._inflate && this._inflate.destroy) {
        this._inflate.destroy();
      }
      if (this._filter) {
        this._filter.destroy();
        this._filter.on("error", function() {
        });
      }
      this.errord = true;
    };
    ParserAsync.prototype._inflateData = function(data) {
      if (!this._inflate) {
        if (this._bitmapInfo.interlace) {
          this._inflate = zlib.createInflate();
          this._inflate.on("error", this.emit.bind(this, "error"));
          this._filter.on("complete", this._complete.bind(this));
          this._inflate.pipe(this._filter);
        } else {
          let rowSize = (this._bitmapInfo.width * this._bitmapInfo.bpp * this._bitmapInfo.depth + 7 >> 3) + 1;
          let imageSize = rowSize * this._bitmapInfo.height;
          let chunkSize = Math.max(imageSize, zlib.Z_MIN_CHUNK);
          this._inflate = zlib.createInflate({ chunkSize });
          let leftToInflate = imageSize;
          let emitError = this.emit.bind(this, "error");
          this._inflate.on("error", function(err2) {
            if (!leftToInflate) {
              return;
            }
            emitError(err2);
          });
          this._filter.on("complete", this._complete.bind(this));
          let filterWrite = this._filter.write.bind(this._filter);
          this._inflate.on("data", function(chunk) {
            if (!leftToInflate) {
              return;
            }
            if (chunk.length > leftToInflate) {
              chunk = chunk.slice(0, leftToInflate);
            }
            leftToInflate -= chunk.length;
            filterWrite(chunk);
          });
          this._inflate.on("end", this._filter.end.bind(this._filter));
        }
      }
      this._inflate.write(data);
    };
    ParserAsync.prototype._handleMetaData = function(metaData) {
      this._metaData = metaData;
      this._bitmapInfo = Object.create(metaData);
      this._filter = new FilterAsync(this._bitmapInfo);
    };
    ParserAsync.prototype._handleTransColor = function(transColor) {
      this._bitmapInfo.transColor = transColor;
    };
    ParserAsync.prototype._handlePalette = function(palette) {
      this._bitmapInfo.palette = palette;
    };
    ParserAsync.prototype._simpleTransparency = function() {
      this._metaData.alpha = true;
    };
    ParserAsync.prototype._headersFinished = function() {
      this.emit("metadata", this._metaData);
    };
    ParserAsync.prototype._finished = function() {
      if (this.errord) {
        return;
      }
      if (!this._inflate) {
        this.emit("error", "No Inflate block");
      } else {
        this._inflate.end();
      }
    };
    ParserAsync.prototype._complete = function(filteredData) {
      if (this.errord) {
        return;
      }
      let normalisedBitmapData;
      try {
        let bitmapData = bitmapper.dataToBitMap(filteredData, this._bitmapInfo);
        normalisedBitmapData = formatNormaliser(bitmapData, this._bitmapInfo);
        bitmapData = null;
      } catch (ex) {
        this._handleError(ex);
        return;
      }
      this.emit("parsed", normalisedBitmapData);
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/bitpacker.js
var require_bitpacker = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/bitpacker.js"(exports, module) {
    "use strict";
    var constants = require_constants();
    module.exports = function(dataIn, width, height, options) {
      let outHasAlpha = [constants.COLORTYPE_COLOR_ALPHA, constants.COLORTYPE_ALPHA].indexOf(
        options.colorType
      ) !== -1;
      if (options.colorType === options.inputColorType) {
        let bigEndian = (function() {
          let buffer = new ArrayBuffer(2);
          new DataView(buffer).setInt16(
            0,
            256,
            true
            /* littleEndian */
          );
          return new Int16Array(buffer)[0] !== 256;
        })();
        if (options.bitDepth === 8 || options.bitDepth === 16 && bigEndian) {
          return dataIn;
        }
      }
      let data = options.bitDepth !== 16 ? dataIn : new Uint16Array(dataIn.buffer);
      let maxValue = 255;
      let inBpp = constants.COLORTYPE_TO_BPP_MAP[options.inputColorType];
      if (inBpp === 4 && !options.inputHasAlpha) {
        inBpp = 3;
      }
      let outBpp = constants.COLORTYPE_TO_BPP_MAP[options.colorType];
      if (options.bitDepth === 16) {
        maxValue = 65535;
        outBpp *= 2;
      }
      let outData = Buffer.alloc(width * height * outBpp);
      let inIndex = 0;
      let outIndex = 0;
      let bgColor = options.bgColor || {};
      if (bgColor.red === void 0) {
        bgColor.red = maxValue;
      }
      if (bgColor.green === void 0) {
        bgColor.green = maxValue;
      }
      if (bgColor.blue === void 0) {
        bgColor.blue = maxValue;
      }
      function getRGBA() {
        let red;
        let green;
        let blue;
        let alpha = maxValue;
        switch (options.inputColorType) {
          case constants.COLORTYPE_COLOR_ALPHA:
            alpha = data[inIndex + 3];
            red = data[inIndex];
            green = data[inIndex + 1];
            blue = data[inIndex + 2];
            break;
          case constants.COLORTYPE_COLOR:
            red = data[inIndex];
            green = data[inIndex + 1];
            blue = data[inIndex + 2];
            break;
          case constants.COLORTYPE_ALPHA:
            alpha = data[inIndex + 1];
            red = data[inIndex];
            green = red;
            blue = red;
            break;
          case constants.COLORTYPE_GRAYSCALE:
            red = data[inIndex];
            green = red;
            blue = red;
            break;
          default:
            throw new Error(
              "input color type:" + options.inputColorType + " is not supported at present"
            );
        }
        if (options.inputHasAlpha) {
          if (!outHasAlpha) {
            alpha /= maxValue;
            red = Math.min(
              Math.max(Math.round((1 - alpha) * bgColor.red + alpha * red), 0),
              maxValue
            );
            green = Math.min(
              Math.max(Math.round((1 - alpha) * bgColor.green + alpha * green), 0),
              maxValue
            );
            blue = Math.min(
              Math.max(Math.round((1 - alpha) * bgColor.blue + alpha * blue), 0),
              maxValue
            );
          }
        }
        return { red, green, blue, alpha };
      }
      __name(getRGBA, "getRGBA");
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let rgba = getRGBA(data, inIndex);
          switch (options.colorType) {
            case constants.COLORTYPE_COLOR_ALPHA:
            case constants.COLORTYPE_COLOR:
              if (options.bitDepth === 8) {
                outData[outIndex] = rgba.red;
                outData[outIndex + 1] = rgba.green;
                outData[outIndex + 2] = rgba.blue;
                if (outHasAlpha) {
                  outData[outIndex + 3] = rgba.alpha;
                }
              } else {
                outData.writeUInt16BE(rgba.red, outIndex);
                outData.writeUInt16BE(rgba.green, outIndex + 2);
                outData.writeUInt16BE(rgba.blue, outIndex + 4);
                if (outHasAlpha) {
                  outData.writeUInt16BE(rgba.alpha, outIndex + 6);
                }
              }
              break;
            case constants.COLORTYPE_ALPHA:
            case constants.COLORTYPE_GRAYSCALE: {
              let grayscale = (rgba.red + rgba.green + rgba.blue) / 3;
              if (options.bitDepth === 8) {
                outData[outIndex] = grayscale;
                if (outHasAlpha) {
                  outData[outIndex + 1] = rgba.alpha;
                }
              } else {
                outData.writeUInt16BE(grayscale, outIndex);
                if (outHasAlpha) {
                  outData.writeUInt16BE(rgba.alpha, outIndex + 2);
                }
              }
              break;
            }
            default:
              throw new Error("unrecognised color Type " + options.colorType);
          }
          inIndex += inBpp;
          outIndex += outBpp;
        }
      }
      return outData;
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/filter-pack.js
var require_filter_pack = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/filter-pack.js"(exports, module) {
    "use strict";
    var paethPredictor = require_paeth_predictor();
    function filterNone(pxData, pxPos, byteWidth, rawData, rawPos) {
      for (let x = 0; x < byteWidth; x++) {
        rawData[rawPos + x] = pxData[pxPos + x];
      }
    }
    __name(filterNone, "filterNone");
    function filterSumNone(pxData, pxPos, byteWidth) {
      let sum = 0;
      let length = pxPos + byteWidth;
      for (let i = pxPos; i < length; i++) {
        sum += Math.abs(pxData[i]);
      }
      return sum;
    }
    __name(filterSumNone, "filterSumNone");
    function filterSub(pxData, pxPos, byteWidth, rawData, rawPos, bpp) {
      for (let x = 0; x < byteWidth; x++) {
        let left = x >= bpp ? pxData[pxPos + x - bpp] : 0;
        let val = pxData[pxPos + x] - left;
        rawData[rawPos + x] = val;
      }
    }
    __name(filterSub, "filterSub");
    function filterSumSub(pxData, pxPos, byteWidth, bpp) {
      let sum = 0;
      for (let x = 0; x < byteWidth; x++) {
        let left = x >= bpp ? pxData[pxPos + x - bpp] : 0;
        let val = pxData[pxPos + x] - left;
        sum += Math.abs(val);
      }
      return sum;
    }
    __name(filterSumSub, "filterSumSub");
    function filterUp(pxData, pxPos, byteWidth, rawData, rawPos) {
      for (let x = 0; x < byteWidth; x++) {
        let up = pxPos > 0 ? pxData[pxPos + x - byteWidth] : 0;
        let val = pxData[pxPos + x] - up;
        rawData[rawPos + x] = val;
      }
    }
    __name(filterUp, "filterUp");
    function filterSumUp(pxData, pxPos, byteWidth) {
      let sum = 0;
      let length = pxPos + byteWidth;
      for (let x = pxPos; x < length; x++) {
        let up = pxPos > 0 ? pxData[x - byteWidth] : 0;
        let val = pxData[x] - up;
        sum += Math.abs(val);
      }
      return sum;
    }
    __name(filterSumUp, "filterSumUp");
    function filterAvg(pxData, pxPos, byteWidth, rawData, rawPos, bpp) {
      for (let x = 0; x < byteWidth; x++) {
        let left = x >= bpp ? pxData[pxPos + x - bpp] : 0;
        let up = pxPos > 0 ? pxData[pxPos + x - byteWidth] : 0;
        let val = pxData[pxPos + x] - (left + up >> 1);
        rawData[rawPos + x] = val;
      }
    }
    __name(filterAvg, "filterAvg");
    function filterSumAvg(pxData, pxPos, byteWidth, bpp) {
      let sum = 0;
      for (let x = 0; x < byteWidth; x++) {
        let left = x >= bpp ? pxData[pxPos + x - bpp] : 0;
        let up = pxPos > 0 ? pxData[pxPos + x - byteWidth] : 0;
        let val = pxData[pxPos + x] - (left + up >> 1);
        sum += Math.abs(val);
      }
      return sum;
    }
    __name(filterSumAvg, "filterSumAvg");
    function filterPaeth(pxData, pxPos, byteWidth, rawData, rawPos, bpp) {
      for (let x = 0; x < byteWidth; x++) {
        let left = x >= bpp ? pxData[pxPos + x - bpp] : 0;
        let up = pxPos > 0 ? pxData[pxPos + x - byteWidth] : 0;
        let upleft = pxPos > 0 && x >= bpp ? pxData[pxPos + x - (byteWidth + bpp)] : 0;
        let val = pxData[pxPos + x] - paethPredictor(left, up, upleft);
        rawData[rawPos + x] = val;
      }
    }
    __name(filterPaeth, "filterPaeth");
    function filterSumPaeth(pxData, pxPos, byteWidth, bpp) {
      let sum = 0;
      for (let x = 0; x < byteWidth; x++) {
        let left = x >= bpp ? pxData[pxPos + x - bpp] : 0;
        let up = pxPos > 0 ? pxData[pxPos + x - byteWidth] : 0;
        let upleft = pxPos > 0 && x >= bpp ? pxData[pxPos + x - (byteWidth + bpp)] : 0;
        let val = pxData[pxPos + x] - paethPredictor(left, up, upleft);
        sum += Math.abs(val);
      }
      return sum;
    }
    __name(filterSumPaeth, "filterSumPaeth");
    var filters = {
      0: filterNone,
      1: filterSub,
      2: filterUp,
      3: filterAvg,
      4: filterPaeth
    };
    var filterSums = {
      0: filterSumNone,
      1: filterSumSub,
      2: filterSumUp,
      3: filterSumAvg,
      4: filterSumPaeth
    };
    module.exports = function(pxData, width, height, options, bpp) {
      let filterTypes;
      if (!("filterType" in options) || options.filterType === -1) {
        filterTypes = [0, 1, 2, 3, 4];
      } else if (typeof options.filterType === "number") {
        filterTypes = [options.filterType];
      } else {
        throw new Error("unrecognised filter types");
      }
      if (options.bitDepth === 16) {
        bpp *= 2;
      }
      let byteWidth = width * bpp;
      let rawPos = 0;
      let pxPos = 0;
      let rawData = Buffer.alloc((byteWidth + 1) * height);
      let sel = filterTypes[0];
      for (let y = 0; y < height; y++) {
        if (filterTypes.length > 1) {
          let min = Infinity;
          for (let i = 0; i < filterTypes.length; i++) {
            let sum = filterSums[filterTypes[i]](pxData, pxPos, byteWidth, bpp);
            if (sum < min) {
              sel = filterTypes[i];
              min = sum;
            }
          }
        }
        rawData[rawPos] = sel;
        rawPos++;
        filters[sel](pxData, pxPos, byteWidth, rawData, rawPos, bpp);
        rawPos += byteWidth;
        pxPos += byteWidth;
      }
      return rawData;
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/packer.js
var require_packer = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/packer.js"(exports, module) {
    "use strict";
    var constants = require_constants();
    var CrcStream = require_crc();
    var bitPacker = require_bitpacker();
    var filter = require_filter_pack();
    var zlib = __require("zlib");
    var Packer = module.exports = function(options) {
      this._options = options;
      options.deflateChunkSize = options.deflateChunkSize || 32 * 1024;
      options.deflateLevel = options.deflateLevel != null ? options.deflateLevel : 9;
      options.deflateStrategy = options.deflateStrategy != null ? options.deflateStrategy : 3;
      options.inputHasAlpha = options.inputHasAlpha != null ? options.inputHasAlpha : true;
      options.deflateFactory = options.deflateFactory || zlib.createDeflate;
      options.bitDepth = options.bitDepth || 8;
      options.colorType = typeof options.colorType === "number" ? options.colorType : constants.COLORTYPE_COLOR_ALPHA;
      options.inputColorType = typeof options.inputColorType === "number" ? options.inputColorType : constants.COLORTYPE_COLOR_ALPHA;
      if ([
        constants.COLORTYPE_GRAYSCALE,
        constants.COLORTYPE_COLOR,
        constants.COLORTYPE_COLOR_ALPHA,
        constants.COLORTYPE_ALPHA
      ].indexOf(options.colorType) === -1) {
        throw new Error(
          "option color type:" + options.colorType + " is not supported at present"
        );
      }
      if ([
        constants.COLORTYPE_GRAYSCALE,
        constants.COLORTYPE_COLOR,
        constants.COLORTYPE_COLOR_ALPHA,
        constants.COLORTYPE_ALPHA
      ].indexOf(options.inputColorType) === -1) {
        throw new Error(
          "option input color type:" + options.inputColorType + " is not supported at present"
        );
      }
      if (options.bitDepth !== 8 && options.bitDepth !== 16) {
        throw new Error(
          "option bit depth:" + options.bitDepth + " is not supported at present"
        );
      }
    };
    Packer.prototype.getDeflateOptions = function() {
      return {
        chunkSize: this._options.deflateChunkSize,
        level: this._options.deflateLevel,
        strategy: this._options.deflateStrategy
      };
    };
    Packer.prototype.createDeflate = function() {
      return this._options.deflateFactory(this.getDeflateOptions());
    };
    Packer.prototype.filterData = function(data, width, height) {
      let packedData = bitPacker(data, width, height, this._options);
      let bpp = constants.COLORTYPE_TO_BPP_MAP[this._options.colorType];
      let filteredData = filter(packedData, width, height, this._options, bpp);
      return filteredData;
    };
    Packer.prototype._packChunk = function(type, data) {
      let len = data ? data.length : 0;
      let buf = Buffer.alloc(len + 12);
      buf.writeUInt32BE(len, 0);
      buf.writeUInt32BE(type, 4);
      if (data) {
        data.copy(buf, 8);
      }
      buf.writeInt32BE(
        CrcStream.crc32(buf.slice(4, buf.length - 4)),
        buf.length - 4
      );
      return buf;
    };
    Packer.prototype.packGAMA = function(gamma) {
      let buf = Buffer.alloc(4);
      buf.writeUInt32BE(Math.floor(gamma * constants.GAMMA_DIVISION), 0);
      return this._packChunk(constants.TYPE_gAMA, buf);
    };
    Packer.prototype.packIHDR = function(width, height) {
      let buf = Buffer.alloc(13);
      buf.writeUInt32BE(width, 0);
      buf.writeUInt32BE(height, 4);
      buf[8] = this._options.bitDepth;
      buf[9] = this._options.colorType;
      buf[10] = 0;
      buf[11] = 0;
      buf[12] = 0;
      return this._packChunk(constants.TYPE_IHDR, buf);
    };
    Packer.prototype.packIDAT = function(data) {
      return this._packChunk(constants.TYPE_IDAT, data);
    };
    Packer.prototype.packIEND = function() {
      return this._packChunk(constants.TYPE_IEND, null);
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/packer-async.js
var require_packer_async = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/packer-async.js"(exports, module) {
    "use strict";
    var util = __require("util");
    var Stream = __require("stream");
    var constants = require_constants();
    var Packer = require_packer();
    var PackerAsync = module.exports = function(opt) {
      Stream.call(this);
      let options = opt || {};
      this._packer = new Packer(options);
      this._deflate = this._packer.createDeflate();
      this.readable = true;
    };
    util.inherits(PackerAsync, Stream);
    PackerAsync.prototype.pack = function(data, width, height, gamma) {
      this.emit("data", Buffer.from(constants.PNG_SIGNATURE));
      this.emit("data", this._packer.packIHDR(width, height));
      if (gamma) {
        this.emit("data", this._packer.packGAMA(gamma));
      }
      let filteredData = this._packer.filterData(data, width, height);
      this._deflate.on("error", this.emit.bind(this, "error"));
      this._deflate.on(
        "data",
        function(compressedData) {
          this.emit("data", this._packer.packIDAT(compressedData));
        }.bind(this)
      );
      this._deflate.on(
        "end",
        function() {
          this.emit("data", this._packer.packIEND());
          this.emit("end");
        }.bind(this)
      );
      this._deflate.end(filteredData);
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/sync-inflate.js
var require_sync_inflate = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/sync-inflate.js"(exports, module) {
    "use strict";
    var assert = __require("assert").ok;
    var zlib = __require("zlib");
    var util = __require("util");
    var kMaxLength = __require("buffer").kMaxLength;
    function Inflate(opts) {
      if (!(this instanceof Inflate)) {
        return new Inflate(opts);
      }
      if (opts && opts.chunkSize < zlib.Z_MIN_CHUNK) {
        opts.chunkSize = zlib.Z_MIN_CHUNK;
      }
      zlib.Inflate.call(this, opts);
      this._offset = this._offset === void 0 ? this._outOffset : this._offset;
      this._buffer = this._buffer || this._outBuffer;
      if (opts && opts.maxLength != null) {
        this._maxLength = opts.maxLength;
      }
    }
    __name(Inflate, "Inflate");
    function createInflate(opts) {
      return new Inflate(opts);
    }
    __name(createInflate, "createInflate");
    function _close(engine, callback) {
      if (callback) {
        process.nextTick(callback);
      }
      if (!engine._handle) {
        return;
      }
      engine._handle.close();
      engine._handle = null;
    }
    __name(_close, "_close");
    Inflate.prototype._processChunk = function(chunk, flushFlag, asyncCb) {
      if (typeof asyncCb === "function") {
        return zlib.Inflate._processChunk.call(this, chunk, flushFlag, asyncCb);
      }
      let self = this;
      let availInBefore = chunk && chunk.length;
      let availOutBefore = this._chunkSize - this._offset;
      let leftToInflate = this._maxLength;
      let inOff = 0;
      let buffers = [];
      let nread = 0;
      let error;
      this.on("error", function(err2) {
        error = err2;
      });
      function handleChunk(availInAfter, availOutAfter) {
        if (self._hadError) {
          return;
        }
        let have = availOutBefore - availOutAfter;
        assert(have >= 0, "have should not go down");
        if (have > 0) {
          let out2 = self._buffer.slice(self._offset, self._offset + have);
          self._offset += have;
          if (out2.length > leftToInflate) {
            out2 = out2.slice(0, leftToInflate);
          }
          buffers.push(out2);
          nread += out2.length;
          leftToInflate -= out2.length;
          if (leftToInflate === 0) {
            return false;
          }
        }
        if (availOutAfter === 0 || self._offset >= self._chunkSize) {
          availOutBefore = self._chunkSize;
          self._offset = 0;
          self._buffer = Buffer.allocUnsafe(self._chunkSize);
        }
        if (availOutAfter === 0) {
          inOff += availInBefore - availInAfter;
          availInBefore = availInAfter;
          return true;
        }
        return false;
      }
      __name(handleChunk, "handleChunk");
      assert(this._handle, "zlib binding closed");
      let res;
      do {
        res = this._handle.writeSync(
          flushFlag,
          chunk,
          // in
          inOff,
          // in_off
          availInBefore,
          // in_len
          this._buffer,
          // out
          this._offset,
          //out_off
          availOutBefore
        );
        res = res || this._writeState;
      } while (!this._hadError && handleChunk(res[0], res[1]));
      if (this._hadError) {
        throw error;
      }
      if (nread >= kMaxLength) {
        _close(this);
        throw new RangeError(
          "Cannot create final Buffer. It would be larger than 0x" + kMaxLength.toString(16) + " bytes"
        );
      }
      let buf = Buffer.concat(buffers, nread);
      _close(this);
      return buf;
    };
    util.inherits(Inflate, zlib.Inflate);
    function zlibBufferSync(engine, buffer) {
      if (typeof buffer === "string") {
        buffer = Buffer.from(buffer);
      }
      if (!(buffer instanceof Buffer)) {
        throw new TypeError("Not a string or buffer");
      }
      let flushFlag = engine._finishFlushFlag;
      if (flushFlag == null) {
        flushFlag = zlib.Z_FINISH;
      }
      return engine._processChunk(buffer, flushFlag);
    }
    __name(zlibBufferSync, "zlibBufferSync");
    function inflateSync(buffer, opts) {
      return zlibBufferSync(new Inflate(opts), buffer);
    }
    __name(inflateSync, "inflateSync");
    module.exports = exports = inflateSync;
    exports.Inflate = Inflate;
    exports.createInflate = createInflate;
    exports.inflateSync = inflateSync;
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/sync-reader.js
var require_sync_reader = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/sync-reader.js"(exports, module) {
    "use strict";
    var SyncReader = module.exports = function(buffer) {
      this._buffer = buffer;
      this._reads = [];
    };
    SyncReader.prototype.read = function(length, callback) {
      this._reads.push({
        length: Math.abs(length),
        // if length < 0 then at most this length
        allowLess: length < 0,
        func: callback
      });
    };
    SyncReader.prototype.process = function() {
      while (this._reads.length > 0 && this._buffer.length) {
        let read = this._reads[0];
        if (this._buffer.length && (this._buffer.length >= read.length || read.allowLess)) {
          this._reads.shift();
          let buf = this._buffer;
          this._buffer = buf.slice(read.length);
          read.func.call(this, buf.slice(0, read.length));
        } else {
          break;
        }
      }
      if (this._reads.length > 0) {
        return new Error("There are some read requests waitng on finished stream");
      }
      if (this._buffer.length > 0) {
        return new Error("unrecognised content at end of stream");
      }
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/filter-parse-sync.js
var require_filter_parse_sync = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/filter-parse-sync.js"(exports) {
    "use strict";
    var SyncReader = require_sync_reader();
    var Filter = require_filter_parse();
    exports.process = function(inBuffer, bitmapInfo) {
      let outBuffers = [];
      let reader = new SyncReader(inBuffer);
      let filter = new Filter(bitmapInfo, {
        read: reader.read.bind(reader),
        write: /* @__PURE__ */ __name(function(bufferPart) {
          outBuffers.push(bufferPart);
        }, "write"),
        complete: /* @__PURE__ */ __name(function() {
        }, "complete")
      });
      filter.start();
      reader.process();
      return Buffer.concat(outBuffers);
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/parser-sync.js
var require_parser_sync = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/parser-sync.js"(exports, module) {
    "use strict";
    var hasSyncZlib = true;
    var zlib = __require("zlib");
    var inflateSync = require_sync_inflate();
    if (!zlib.deflateSync) {
      hasSyncZlib = false;
    }
    var SyncReader = require_sync_reader();
    var FilterSync = require_filter_parse_sync();
    var Parser = require_parser();
    var bitmapper = require_bitmapper();
    var formatNormaliser = require_format_normaliser();
    module.exports = function(buffer, options) {
      if (!hasSyncZlib) {
        throw new Error(
          "To use the sync capability of this library in old node versions, please pin pngjs to v2.3.0"
        );
      }
      let err2;
      function handleError(_err_) {
        err2 = _err_;
      }
      __name(handleError, "handleError");
      let metaData;
      function handleMetaData(_metaData_) {
        metaData = _metaData_;
      }
      __name(handleMetaData, "handleMetaData");
      function handleTransColor(transColor) {
        metaData.transColor = transColor;
      }
      __name(handleTransColor, "handleTransColor");
      function handlePalette(palette) {
        metaData.palette = palette;
      }
      __name(handlePalette, "handlePalette");
      function handleSimpleTransparency() {
        metaData.alpha = true;
      }
      __name(handleSimpleTransparency, "handleSimpleTransparency");
      let gamma;
      function handleGamma(_gamma_) {
        gamma = _gamma_;
      }
      __name(handleGamma, "handleGamma");
      let inflateDataList = [];
      function handleInflateData(inflatedData2) {
        inflateDataList.push(inflatedData2);
      }
      __name(handleInflateData, "handleInflateData");
      let reader = new SyncReader(buffer);
      let parser = new Parser(options, {
        read: reader.read.bind(reader),
        error: handleError,
        metadata: handleMetaData,
        gamma: handleGamma,
        palette: handlePalette,
        transColor: handleTransColor,
        inflateData: handleInflateData,
        simpleTransparency: handleSimpleTransparency
      });
      parser.start();
      reader.process();
      if (err2) {
        throw err2;
      }
      let inflateData = Buffer.concat(inflateDataList);
      inflateDataList.length = 0;
      let inflatedData;
      if (metaData.interlace) {
        inflatedData = zlib.inflateSync(inflateData);
      } else {
        let rowSize = (metaData.width * metaData.bpp * metaData.depth + 7 >> 3) + 1;
        let imageSize = rowSize * metaData.height;
        inflatedData = inflateSync(inflateData, {
          chunkSize: imageSize,
          maxLength: imageSize
        });
      }
      inflateData = null;
      if (!inflatedData || !inflatedData.length) {
        throw new Error("bad png - invalid inflate data response");
      }
      let unfilteredData = FilterSync.process(inflatedData, metaData);
      inflateData = null;
      let bitmapData = bitmapper.dataToBitMap(unfilteredData, metaData);
      unfilteredData = null;
      let normalisedBitmapData = formatNormaliser(bitmapData, metaData);
      metaData.data = normalisedBitmapData;
      metaData.gamma = gamma || 0;
      return metaData;
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/packer-sync.js
var require_packer_sync = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/packer-sync.js"(exports, module) {
    "use strict";
    var hasSyncZlib = true;
    var zlib = __require("zlib");
    if (!zlib.deflateSync) {
      hasSyncZlib = false;
    }
    var constants = require_constants();
    var Packer = require_packer();
    module.exports = function(metaData, opt) {
      if (!hasSyncZlib) {
        throw new Error(
          "To use the sync capability of this library in old node versions, please pin pngjs to v2.3.0"
        );
      }
      let options = opt || {};
      let packer = new Packer(options);
      let chunks = [];
      chunks.push(Buffer.from(constants.PNG_SIGNATURE));
      chunks.push(packer.packIHDR(metaData.width, metaData.height));
      if (metaData.gamma) {
        chunks.push(packer.packGAMA(metaData.gamma));
      }
      let filteredData = packer.filterData(
        metaData.data,
        metaData.width,
        metaData.height
      );
      let compressedData = zlib.deflateSync(
        filteredData,
        packer.getDeflateOptions()
      );
      filteredData = null;
      if (!compressedData || !compressedData.length) {
        throw new Error("bad png - invalid compressed data response");
      }
      chunks.push(packer.packIDAT(compressedData));
      chunks.push(packer.packIEND());
      return Buffer.concat(chunks);
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/png-sync.js
var require_png_sync = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/png-sync.js"(exports) {
    "use strict";
    var parse5 = require_parser_sync();
    var pack = require_packer_sync();
    exports.read = function(buffer, options) {
      return parse5(buffer, options || {});
    };
    exports.write = function(png, options) {
      return pack(png, options);
    };
  }
});

// node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/png.js
var require_png = __commonJS({
  "node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs/lib/png.js"(exports) {
    "use strict";
    var util = __require("util");
    var Stream = __require("stream");
    var Parser = require_parser_async();
    var Packer = require_packer_async();
    var PNGSync = require_png_sync();
    var PNG = exports.PNG = function(options) {
      Stream.call(this);
      options = options || {};
      this.width = options.width | 0;
      this.height = options.height | 0;
      this.data = this.width > 0 && this.height > 0 ? Buffer.alloc(4 * this.width * this.height) : null;
      if (options.fill && this.data) {
        this.data.fill(0);
      }
      this.gamma = 0;
      this.readable = this.writable = true;
      this._parser = new Parser(options);
      this._parser.on("error", this.emit.bind(this, "error"));
      this._parser.on("close", this._handleClose.bind(this));
      this._parser.on("metadata", this._metadata.bind(this));
      this._parser.on("gamma", this._gamma.bind(this));
      this._parser.on(
        "parsed",
        function(data) {
          this.data = data;
          this.emit("parsed", data);
        }.bind(this)
      );
      this._packer = new Packer(options);
      this._packer.on("data", this.emit.bind(this, "data"));
      this._packer.on("end", this.emit.bind(this, "end"));
      this._parser.on("close", this._handleClose.bind(this));
      this._packer.on("error", this.emit.bind(this, "error"));
    };
    util.inherits(PNG, Stream);
    PNG.sync = PNGSync;
    PNG.prototype.pack = function() {
      if (!this.data || !this.data.length) {
        this.emit("error", "No data provided");
        return this;
      }
      process.nextTick(
        function() {
          this._packer.pack(this.data, this.width, this.height, this.gamma);
        }.bind(this)
      );
      return this;
    };
    PNG.prototype.parse = function(data, callback) {
      if (callback) {
        let onParsed, onError;
        onParsed = function(parsedData) {
          this.removeListener("error", onError);
          this.data = parsedData;
          callback(null, this);
        }.bind(this);
        onError = function(err2) {
          this.removeListener("parsed", onParsed);
          callback(err2, null);
        }.bind(this);
        this.once("parsed", onParsed);
        this.once("error", onError);
      }
      this.end(data);
      return this;
    };
    PNG.prototype.write = function(data) {
      this._parser.write(data);
      return true;
    };
    PNG.prototype.end = function(data) {
      this._parser.end(data);
    };
    PNG.prototype._metadata = function(metadata) {
      this.width = metadata.width;
      this.height = metadata.height;
      this.emit("metadata", metadata);
    };
    PNG.prototype._gamma = function(gamma) {
      this.gamma = gamma;
    };
    PNG.prototype._handleClose = function() {
      if (!this._parser.writable && !this._packer.readable) {
        this.emit("close");
      }
    };
    PNG.bitblt = function(src, dst, srcX, srcY, width, height, deltaX, deltaY) {
      srcX |= 0;
      srcY |= 0;
      width |= 0;
      height |= 0;
      deltaX |= 0;
      deltaY |= 0;
      if (srcX > src.width || srcY > src.height || srcX + width > src.width || srcY + height > src.height) {
        throw new Error("bitblt reading outside image");
      }
      if (deltaX > dst.width || deltaY > dst.height || deltaX + width > dst.width || deltaY + height > dst.height) {
        throw new Error("bitblt writing outside image");
      }
      for (let y = 0; y < height; y++) {
        src.data.copy(
          dst.data,
          (deltaY + y) * dst.width + deltaX << 2,
          (srcY + y) * src.width + srcX << 2,
          (srcY + y) * src.width + srcX + width << 2
        );
      }
    };
    PNG.prototype.bitblt = function(dst, srcX, srcY, width, height, deltaX, deltaY) {
      PNG.bitblt(this, dst, srcX, srcY, width, height, deltaX, deltaY);
      return this;
    };
    PNG.adjustGamma = function(src) {
      if (src.gamma) {
        for (let y = 0; y < src.height; y++) {
          for (let x = 0; x < src.width; x++) {
            let idx = src.width * y + x << 2;
            for (let i = 0; i < 3; i++) {
              let sample = src.data[idx + i] / 255;
              sample = Math.pow(sample, 1 / 2.2 / src.gamma);
              src.data[idx + i] = Math.round(sample * 255);
            }
          }
        }
        src.gamma = 0;
      }
    };
    PNG.prototype.adjustGamma = function() {
      PNG.adjustGamma(this);
    };
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/utils.js
var require_utils2 = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/utils.js"(exports) {
    function hex2rgba(hex) {
      if (typeof hex === "number") {
        hex = hex.toString();
      }
      if (typeof hex !== "string") {
        throw new Error("Color should be defined as hex string");
      }
      let hexCode = hex.slice().replace("#", "").split("");
      if (hexCode.length < 3 || hexCode.length === 5 || hexCode.length > 8) {
        throw new Error("Invalid hex color: " + hex);
      }
      if (hexCode.length === 3 || hexCode.length === 4) {
        hexCode = Array.prototype.concat.apply([], hexCode.map(function(c) {
          return [c, c];
        }));
      }
      if (hexCode.length === 6) hexCode.push("F", "F");
      const hexValue = parseInt(hexCode.join(""), 16);
      return {
        r: hexValue >> 24 & 255,
        g: hexValue >> 16 & 255,
        b: hexValue >> 8 & 255,
        a: hexValue & 255,
        hex: "#" + hexCode.slice(0, 6).join("")
      };
    }
    __name(hex2rgba, "hex2rgba");
    exports.getOptions = /* @__PURE__ */ __name(function getOptions(options) {
      if (!options) options = {};
      if (!options.color) options.color = {};
      const margin = typeof options.margin === "undefined" || options.margin === null || options.margin < 0 ? 4 : options.margin;
      const width = options.width && options.width >= 21 ? options.width : void 0;
      const scale = options.scale || 4;
      return {
        width,
        scale: width ? 4 : scale,
        margin,
        color: {
          dark: hex2rgba(options.color.dark || "#000000ff"),
          light: hex2rgba(options.color.light || "#ffffffff")
        },
        type: options.type,
        rendererOpts: options.rendererOpts || {}
      };
    }, "getOptions");
    exports.getScale = /* @__PURE__ */ __name(function getScale(qrSize, opts) {
      return opts.width && opts.width >= qrSize + opts.margin * 2 ? opts.width / (qrSize + opts.margin * 2) : opts.scale;
    }, "getScale");
    exports.getImageWidth = /* @__PURE__ */ __name(function getImageWidth(qrSize, opts) {
      const scale = exports.getScale(qrSize, opts);
      return Math.floor((qrSize + opts.margin * 2) * scale);
    }, "getImageWidth");
    exports.qrToImageData = /* @__PURE__ */ __name(function qrToImageData(imgData, qr, opts) {
      const size = qr.modules.size;
      const data = qr.modules.data;
      const scale = exports.getScale(size, opts);
      const symbolSize = Math.floor((size + opts.margin * 2) * scale);
      const scaledMargin = opts.margin * scale;
      const palette = [opts.color.light, opts.color.dark];
      for (let i = 0; i < symbolSize; i++) {
        for (let j = 0; j < symbolSize; j++) {
          let posDst = (i * symbolSize + j) * 4;
          let pxColor = opts.color.light;
          if (i >= scaledMargin && j >= scaledMargin && i < symbolSize - scaledMargin && j < symbolSize - scaledMargin) {
            const iSrc = Math.floor((i - scaledMargin) / scale);
            const jSrc = Math.floor((j - scaledMargin) / scale);
            pxColor = palette[data[iSrc * size + jSrc] ? 1 : 0];
          }
          imgData[posDst++] = pxColor.r;
          imgData[posDst++] = pxColor.g;
          imgData[posDst++] = pxColor.b;
          imgData[posDst] = pxColor.a;
        }
      }
    }, "qrToImageData");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/png.js
var require_png2 = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/png.js"(exports) {
    var fs = __require("fs");
    var PNG = require_png().PNG;
    var Utils = require_utils2();
    exports.render = /* @__PURE__ */ __name(function render2(qrData, options) {
      const opts = Utils.getOptions(options);
      const pngOpts = opts.rendererOpts;
      const size = Utils.getImageWidth(qrData.modules.size, opts);
      pngOpts.width = size;
      pngOpts.height = size;
      const pngImage = new PNG(pngOpts);
      Utils.qrToImageData(pngImage.data, qrData, opts);
      return pngImage;
    }, "render");
    exports.renderToDataURL = /* @__PURE__ */ __name(function renderToDataURL(qrData, options, cb) {
      if (typeof cb === "undefined") {
        cb = options;
        options = void 0;
      }
      exports.renderToBuffer(qrData, options, function(err2, output) {
        if (err2) cb(err2);
        let url = "data:image/png;base64,";
        url += output.toString("base64");
        cb(null, url);
      });
    }, "renderToDataURL");
    exports.renderToBuffer = /* @__PURE__ */ __name(function renderToBuffer(qrData, options, cb) {
      if (typeof cb === "undefined") {
        cb = options;
        options = void 0;
      }
      const png = exports.render(qrData, options);
      const buffer = [];
      png.on("error", cb);
      png.on("data", function(data) {
        buffer.push(data);
      });
      png.on("end", function() {
        cb(null, Buffer.concat(buffer));
      });
      png.pack();
    }, "renderToBuffer");
    exports.renderToFile = /* @__PURE__ */ __name(function renderToFile(path10, qrData, options, cb) {
      if (typeof cb === "undefined") {
        cb = options;
        options = void 0;
      }
      let called = false;
      const done = /* @__PURE__ */ __name((...args) => {
        if (called) return;
        called = true;
        cb.apply(null, args);
      }, "done");
      const stream = fs.createWriteStream(path10);
      stream.on("error", done);
      stream.on("close", done);
      exports.renderToFileStream(stream, qrData, options);
    }, "renderToFile");
    exports.renderToFileStream = /* @__PURE__ */ __name(function renderToFileStream(stream, qrData, options) {
      const png = exports.render(qrData, options);
      png.pack().pipe(stream);
    }, "renderToFileStream");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/utf8.js
var require_utf8 = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/utf8.js"(exports) {
    var Utils = require_utils2();
    var BLOCK_CHAR = {
      WW: " ",
      WB: "\u2584",
      BB: "\u2588",
      BW: "\u2580"
    };
    var INVERTED_BLOCK_CHAR = {
      BB: " ",
      BW: "\u2584",
      WW: "\u2588",
      WB: "\u2580"
    };
    function getBlockChar(top, bottom, blocks) {
      if (top && bottom) return blocks.BB;
      if (top && !bottom) return blocks.BW;
      if (!top && bottom) return blocks.WB;
      return blocks.WW;
    }
    __name(getBlockChar, "getBlockChar");
    exports.render = function(qrData, options, cb) {
      const opts = Utils.getOptions(options);
      let blocks = BLOCK_CHAR;
      if (opts.color.dark.hex === "#ffffff" || opts.color.light.hex === "#000000") {
        blocks = INVERTED_BLOCK_CHAR;
      }
      const size = qrData.modules.size;
      const data = qrData.modules.data;
      let output = "";
      let hMargin = Array(size + opts.margin * 2 + 1).join(blocks.WW);
      hMargin = Array(opts.margin / 2 + 1).join(hMargin + "\n");
      const vMargin = Array(opts.margin + 1).join(blocks.WW);
      output += hMargin;
      for (let i = 0; i < size; i += 2) {
        output += vMargin;
        for (let j = 0; j < size; j++) {
          const topModule = data[i * size + j];
          const bottomModule = data[(i + 1) * size + j];
          output += getBlockChar(topModule, bottomModule, blocks);
        }
        output += vMargin + "\n";
      }
      output += hMargin.slice(0, -1);
      if (typeof cb === "function") {
        cb(null, output);
      }
      return output;
    };
    exports.renderToFile = /* @__PURE__ */ __name(function renderToFile(path10, qrData, options, cb) {
      if (typeof cb === "undefined") {
        cb = options;
        options = void 0;
      }
      const fs = __require("fs");
      const utf8 = exports.render(qrData, options);
      fs.writeFile(path10, utf8, cb);
    }, "renderToFile");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/terminal/terminal.js
var require_terminal = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/terminal/terminal.js"(exports) {
    exports.render = function(qrData, options, cb) {
      const size = qrData.modules.size;
      const data = qrData.modules.data;
      const black = "\x1B[40m  \x1B[0m";
      const white = "\x1B[47m  \x1B[0m";
      let output = "";
      const hMargin = Array(size + 3).join(white);
      const vMargin = Array(2).join(white);
      output += hMargin + "\n";
      for (let i = 0; i < size; ++i) {
        output += white;
        for (let j = 0; j < size; j++) {
          output += data[i * size + j] ? black : white;
        }
        output += vMargin + "\n";
      }
      output += hMargin + "\n";
      if (typeof cb === "function") {
        cb(null, output);
      }
      return output;
    };
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/terminal/terminal-small.js
var require_terminal_small = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/terminal/terminal-small.js"(exports) {
    var backgroundWhite = "\x1B[47m";
    var backgroundBlack = "\x1B[40m";
    var foregroundWhite = "\x1B[37m";
    var foregroundBlack = "\x1B[30m";
    var reset = "\x1B[0m";
    var lineSetupNormal = backgroundWhite + foregroundBlack;
    var lineSetupInverse = backgroundBlack + foregroundWhite;
    var createPalette = /* @__PURE__ */ __name(function(lineSetup, foregroundWhite2, foregroundBlack2) {
      return {
        // 1 ... white, 2 ... black, 0 ... transparent (default)
        "00": reset + " " + lineSetup,
        "01": reset + foregroundWhite2 + "\u2584" + lineSetup,
        "02": reset + foregroundBlack2 + "\u2584" + lineSetup,
        10: reset + foregroundWhite2 + "\u2580" + lineSetup,
        11: " ",
        12: "\u2584",
        20: reset + foregroundBlack2 + "\u2580" + lineSetup,
        21: "\u2580",
        22: "\u2588"
      };
    }, "createPalette");
    var mkCodePixel = /* @__PURE__ */ __name(function(modules, size, x, y) {
      const sizePlus = size + 1;
      if (x >= sizePlus || y >= sizePlus || y < -1 || x < -1) return "0";
      if (x >= size || y >= size || y < 0 || x < 0) return "1";
      const idx = y * size + x;
      return modules[idx] ? "2" : "1";
    }, "mkCodePixel");
    var mkCode = /* @__PURE__ */ __name(function(modules, size, x, y) {
      return mkCodePixel(modules, size, x, y) + mkCodePixel(modules, size, x, y + 1);
    }, "mkCode");
    exports.render = function(qrData, options, cb) {
      const size = qrData.modules.size;
      const data = qrData.modules.data;
      const inverse = !!(options && options.inverse);
      const lineSetup = options && options.inverse ? lineSetupInverse : lineSetupNormal;
      const white = inverse ? foregroundBlack : foregroundWhite;
      const black = inverse ? foregroundWhite : foregroundBlack;
      const palette = createPalette(lineSetup, white, black);
      const newLine = reset + "\n" + lineSetup;
      let output = lineSetup;
      for (let y = -1; y < size + 1; y += 2) {
        for (let x = -1; x < size; x++) {
          output += palette[mkCode(data, size, x, y)];
        }
        output += palette[mkCode(data, size, size, y)] + newLine;
      }
      output += reset;
      if (typeof cb === "function") {
        cb(null, output);
      }
      return output;
    };
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/terminal.js
var require_terminal2 = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/terminal.js"(exports) {
    var big = require_terminal();
    var small = require_terminal_small();
    exports.render = function(qrData, options, cb) {
      if (options && options.small) {
        return small.render(qrData, options, cb);
      }
      return big.render(qrData, options, cb);
    };
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/svg-tag.js
var require_svg_tag = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/svg-tag.js"(exports) {
    var Utils = require_utils2();
    function getColorAttrib(color, attrib) {
      const alpha = color.a / 255;
      const str = attrib + '="' + color.hex + '"';
      return alpha < 1 ? str + " " + attrib + '-opacity="' + alpha.toFixed(2).slice(1) + '"' : str;
    }
    __name(getColorAttrib, "getColorAttrib");
    function svgCmd(cmd, x, y) {
      let str = cmd + x;
      if (typeof y !== "undefined") str += " " + y;
      return str;
    }
    __name(svgCmd, "svgCmd");
    function qrToPath(data, size, margin) {
      let path10 = "";
      let moveBy = 0;
      let newRow = false;
      let lineLength = 0;
      for (let i = 0; i < data.length; i++) {
        const col = Math.floor(i % size);
        const row = Math.floor(i / size);
        if (!col && !newRow) newRow = true;
        if (data[i]) {
          lineLength++;
          if (!(i > 0 && col > 0 && data[i - 1])) {
            path10 += newRow ? svgCmd("M", col + margin, 0.5 + row + margin) : svgCmd("m", moveBy, 0);
            moveBy = 0;
            newRow = false;
          }
          if (!(col + 1 < size && data[i + 1])) {
            path10 += svgCmd("h", lineLength);
            lineLength = 0;
          }
        } else {
          moveBy++;
        }
      }
      return path10;
    }
    __name(qrToPath, "qrToPath");
    exports.render = /* @__PURE__ */ __name(function render2(qrData, options, cb) {
      const opts = Utils.getOptions(options);
      const size = qrData.modules.size;
      const data = qrData.modules.data;
      const qrcodesize = size + opts.margin * 2;
      const bg = !opts.color.light.a ? "" : "<path " + getColorAttrib(opts.color.light, "fill") + ' d="M0 0h' + qrcodesize + "v" + qrcodesize + 'H0z"/>';
      const path10 = "<path " + getColorAttrib(opts.color.dark, "stroke") + ' d="' + qrToPath(data, size, opts.margin) + '"/>';
      const viewBox = 'viewBox="0 0 ' + qrcodesize + " " + qrcodesize + '"';
      const width = !opts.width ? "" : 'width="' + opts.width + '" height="' + opts.width + '" ';
      const svgTag = '<svg xmlns="http://www.w3.org/2000/svg" ' + width + viewBox + ' shape-rendering="crispEdges">' + bg + path10 + "</svg>\n";
      if (typeof cb === "function") {
        cb(null, svgTag);
      }
      return svgTag;
    }, "render");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/svg.js
var require_svg = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/svg.js"(exports) {
    var svgTagRenderer = require_svg_tag();
    exports.render = svgTagRenderer.render;
    exports.renderToFile = /* @__PURE__ */ __name(function renderToFile(path10, qrData, options, cb) {
      if (typeof cb === "undefined") {
        cb = options;
        options = void 0;
      }
      const fs = __require("fs");
      const svgTag = exports.render(qrData, options);
      const xmlStr = '<?xml version="1.0" encoding="utf-8"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">' + svgTag;
      fs.writeFile(path10, xmlStr, cb);
    }, "renderToFile");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/canvas.js
var require_canvas = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/renderer/canvas.js"(exports) {
    var Utils = require_utils2();
    function clearCanvas(ctx, canvas, size) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!canvas.style) canvas.style = {};
      canvas.height = size;
      canvas.width = size;
      canvas.style.height = size + "px";
      canvas.style.width = size + "px";
    }
    __name(clearCanvas, "clearCanvas");
    function getCanvasElement() {
      try {
        return document.createElement("canvas");
      } catch (e) {
        throw new Error("You need to specify a canvas element");
      }
    }
    __name(getCanvasElement, "getCanvasElement");
    exports.render = /* @__PURE__ */ __name(function render2(qrData, canvas, options) {
      let opts = options;
      let canvasEl = canvas;
      if (typeof opts === "undefined" && (!canvas || !canvas.getContext)) {
        opts = canvas;
        canvas = void 0;
      }
      if (!canvas) {
        canvasEl = getCanvasElement();
      }
      opts = Utils.getOptions(opts);
      const size = Utils.getImageWidth(qrData.modules.size, opts);
      const ctx = canvasEl.getContext("2d");
      const image = ctx.createImageData(size, size);
      Utils.qrToImageData(image.data, qrData, opts);
      clearCanvas(ctx, canvasEl, size);
      ctx.putImageData(image, 0, 0);
      return canvasEl;
    }, "render");
    exports.renderToDataURL = /* @__PURE__ */ __name(function renderToDataURL(qrData, canvas, options) {
      let opts = options;
      if (typeof opts === "undefined" && (!canvas || !canvas.getContext)) {
        opts = canvas;
        canvas = void 0;
      }
      if (!opts) opts = {};
      const canvasEl = exports.render(qrData, canvas, opts);
      const type = opts.type || "image/png";
      const rendererOpts = opts.rendererOpts || {};
      return canvasEl.toDataURL(type, rendererOpts.quality);
    }, "renderToDataURL");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/browser.js
var require_browser = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/browser.js"(exports) {
    var canPromise = require_can_promise();
    var QRCode2 = require_qrcode();
    var CanvasRenderer = require_canvas();
    var SvgRenderer = require_svg_tag();
    function renderCanvas(renderFunc, canvas, text3, opts, cb) {
      const args = [].slice.call(arguments, 1);
      const argsNum = args.length;
      const isLastArgCb = typeof args[argsNum - 1] === "function";
      if (!isLastArgCb && !canPromise()) {
        throw new Error("Callback required as last argument");
      }
      if (isLastArgCb) {
        if (argsNum < 2) {
          throw new Error("Too few arguments provided");
        }
        if (argsNum === 2) {
          cb = text3;
          text3 = canvas;
          canvas = opts = void 0;
        } else if (argsNum === 3) {
          if (canvas.getContext && typeof cb === "undefined") {
            cb = opts;
            opts = void 0;
          } else {
            cb = opts;
            opts = text3;
            text3 = canvas;
            canvas = void 0;
          }
        }
      } else {
        if (argsNum < 1) {
          throw new Error("Too few arguments provided");
        }
        if (argsNum === 1) {
          text3 = canvas;
          canvas = opts = void 0;
        } else if (argsNum === 2 && !canvas.getContext) {
          opts = text3;
          text3 = canvas;
          canvas = void 0;
        }
        return new Promise(function(resolve, reject) {
          try {
            const data = QRCode2.create(text3, opts);
            resolve(renderFunc(data, canvas, opts));
          } catch (e) {
            reject(e);
          }
        });
      }
      try {
        const data = QRCode2.create(text3, opts);
        cb(null, renderFunc(data, canvas, opts));
      } catch (e) {
        cb(e);
      }
    }
    __name(renderCanvas, "renderCanvas");
    exports.create = QRCode2.create;
    exports.toCanvas = renderCanvas.bind(null, CanvasRenderer.render);
    exports.toDataURL = renderCanvas.bind(null, CanvasRenderer.renderToDataURL);
    exports.toString = renderCanvas.bind(null, function(data, _, opts) {
      return SvgRenderer.render(data, opts);
    });
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/server.js
var require_server = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/server.js"(exports) {
    var canPromise = require_can_promise();
    var QRCode2 = require_qrcode();
    var PngRenderer = require_png2();
    var Utf8Renderer = require_utf8();
    var TerminalRenderer = require_terminal2();
    var SvgRenderer = require_svg();
    function checkParams(text3, opts, cb) {
      if (typeof text3 === "undefined") {
        throw new Error("String required as first argument");
      }
      if (typeof cb === "undefined") {
        cb = opts;
        opts = {};
      }
      if (typeof cb !== "function") {
        if (!canPromise()) {
          throw new Error("Callback required as last argument");
        } else {
          opts = cb || {};
          cb = null;
        }
      }
      return {
        opts,
        cb
      };
    }
    __name(checkParams, "checkParams");
    function getTypeFromFilename(path10) {
      return path10.slice((path10.lastIndexOf(".") - 1 >>> 0) + 2).toLowerCase();
    }
    __name(getTypeFromFilename, "getTypeFromFilename");
    function getRendererFromType(type) {
      switch (type) {
        case "svg":
          return SvgRenderer;
        case "txt":
        case "utf8":
          return Utf8Renderer;
        case "png":
        case "image/png":
        default:
          return PngRenderer;
      }
    }
    __name(getRendererFromType, "getRendererFromType");
    function getStringRendererFromType(type) {
      switch (type) {
        case "svg":
          return SvgRenderer;
        case "terminal":
          return TerminalRenderer;
        case "utf8":
        default:
          return Utf8Renderer;
      }
    }
    __name(getStringRendererFromType, "getStringRendererFromType");
    function render2(renderFunc, text3, params) {
      if (!params.cb) {
        return new Promise(function(resolve, reject) {
          try {
            const data = QRCode2.create(text3, params.opts);
            return renderFunc(data, params.opts, function(err2, data2) {
              return err2 ? reject(err2) : resolve(data2);
            });
          } catch (e) {
            reject(e);
          }
        });
      }
      try {
        const data = QRCode2.create(text3, params.opts);
        return renderFunc(data, params.opts, params.cb);
      } catch (e) {
        params.cb(e);
      }
    }
    __name(render2, "render");
    exports.create = QRCode2.create;
    exports.toCanvas = require_browser().toCanvas;
    exports.toString = /* @__PURE__ */ __name(function toString(text3, opts, cb) {
      const params = checkParams(text3, opts, cb);
      const type = params.opts ? params.opts.type : void 0;
      const renderer = getStringRendererFromType(type);
      return render2(renderer.render, text3, params);
    }, "toString");
    exports.toDataURL = /* @__PURE__ */ __name(function toDataURL(text3, opts, cb) {
      const params = checkParams(text3, opts, cb);
      const renderer = getRendererFromType(params.opts.type);
      return render2(renderer.renderToDataURL, text3, params);
    }, "toDataURL");
    exports.toBuffer = /* @__PURE__ */ __name(function toBuffer(text3, opts, cb) {
      const params = checkParams(text3, opts, cb);
      const renderer = getRendererFromType(params.opts.type);
      return render2(renderer.renderToBuffer, text3, params);
    }, "toBuffer");
    exports.toFile = /* @__PURE__ */ __name(function toFile(path10, text3, opts, cb) {
      if (typeof path10 !== "string" || !(typeof text3 === "string" || typeof text3 === "object")) {
        throw new Error("Invalid argument");
      }
      if (arguments.length < 3 && !canPromise()) {
        throw new Error("Too few arguments provided");
      }
      const params = checkParams(text3, opts, cb);
      const type = params.opts.type || getTypeFromFilename(path10);
      const renderer = getRendererFromType(type);
      const renderToFile = renderer.renderToFile.bind(null, path10);
      return render2(renderToFile, text3, params);
    }, "toFile");
    exports.toFileStream = /* @__PURE__ */ __name(function toFileStream(stream, text3, opts) {
      if (arguments.length < 2) {
        throw new Error("Too few arguments provided");
      }
      const params = checkParams(text3, opts, stream.emit.bind(stream, "error"));
      const renderer = getRendererFromType("png");
      const renderToFileStream = renderer.renderToFileStream.bind(null, stream);
      render2(renderToFileStream, text3, params);
    }, "toFileStream");
  }
});

// node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/index.js
var require_lib = __commonJS({
  "node_modules/.pnpm/qrcode@1.5.4/node_modules/qrcode/lib/index.js"(exports, module) {
    module.exports = require_server();
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/identity.js
var require_identity = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/identity.js"(exports) {
    "use strict";
    var ALIAS = /* @__PURE__ */ Symbol.for("yaml.alias");
    var DOC = /* @__PURE__ */ Symbol.for("yaml.document");
    var MAP = /* @__PURE__ */ Symbol.for("yaml.map");
    var PAIR = /* @__PURE__ */ Symbol.for("yaml.pair");
    var SCALAR = /* @__PURE__ */ Symbol.for("yaml.scalar");
    var SEQ = /* @__PURE__ */ Symbol.for("yaml.seq");
    var NODE_TYPE = /* @__PURE__ */ Symbol.for("yaml.node.type");
    var isAlias = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === ALIAS, "isAlias");
    var isDocument = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === DOC, "isDocument");
    var isMap6 = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === MAP, "isMap");
    var isPair = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === PAIR, "isPair");
    var isScalar2 = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === SCALAR, "isScalar");
    var isSeq3 = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === SEQ, "isSeq");
    function isCollection2(node) {
      if (node && typeof node === "object")
        switch (node[NODE_TYPE]) {
          case MAP:
          case SEQ:
            return true;
        }
      return false;
    }
    __name(isCollection2, "isCollection");
    function isNode2(node) {
      if (node && typeof node === "object")
        switch (node[NODE_TYPE]) {
          case ALIAS:
          case MAP:
          case SCALAR:
          case SEQ:
            return true;
        }
      return false;
    }
    __name(isNode2, "isNode");
    var hasAnchor = /* @__PURE__ */ __name((node) => (isScalar2(node) || isCollection2(node)) && !!node.anchor, "hasAnchor");
    exports.ALIAS = ALIAS;
    exports.DOC = DOC;
    exports.MAP = MAP;
    exports.NODE_TYPE = NODE_TYPE;
    exports.PAIR = PAIR;
    exports.SCALAR = SCALAR;
    exports.SEQ = SEQ;
    exports.hasAnchor = hasAnchor;
    exports.isAlias = isAlias;
    exports.isCollection = isCollection2;
    exports.isDocument = isDocument;
    exports.isMap = isMap6;
    exports.isNode = isNode2;
    exports.isPair = isPair;
    exports.isScalar = isScalar2;
    exports.isSeq = isSeq3;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/visit.js
var require_visit = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/visit.js"(exports) {
    "use strict";
    var identity = require_identity();
    var BREAK = /* @__PURE__ */ Symbol("break visit");
    var SKIP = /* @__PURE__ */ Symbol("skip children");
    var REMOVE = /* @__PURE__ */ Symbol("remove node");
    function visit(node, visitor) {
      const visitor_ = initVisitor(visitor);
      if (identity.isDocument(node)) {
        const cd = visit_(null, node.contents, visitor_, Object.freeze([node]));
        if (cd === REMOVE)
          node.contents = null;
      } else
        visit_(null, node, visitor_, Object.freeze([]));
    }
    __name(visit, "visit");
    visit.BREAK = BREAK;
    visit.SKIP = SKIP;
    visit.REMOVE = REMOVE;
    function visit_(key, node, visitor, path10) {
      const ctrl = callVisitor(key, node, visitor, path10);
      if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
        replaceNode(key, path10, ctrl);
        return visit_(key, ctrl, visitor, path10);
      }
      if (typeof ctrl !== "symbol") {
        if (identity.isCollection(node)) {
          path10 = Object.freeze(path10.concat(node));
          for (let i = 0; i < node.items.length; ++i) {
            const ci = visit_(i, node.items[i], visitor, path10);
            if (typeof ci === "number")
              i = ci - 1;
            else if (ci === BREAK)
              return BREAK;
            else if (ci === REMOVE) {
              node.items.splice(i, 1);
              i -= 1;
            }
          }
        } else if (identity.isPair(node)) {
          path10 = Object.freeze(path10.concat(node));
          const ck = visit_("key", node.key, visitor, path10);
          if (ck === BREAK)
            return BREAK;
          else if (ck === REMOVE)
            node.key = null;
          const cv = visit_("value", node.value, visitor, path10);
          if (cv === BREAK)
            return BREAK;
          else if (cv === REMOVE)
            node.value = null;
        }
      }
      return ctrl;
    }
    __name(visit_, "visit_");
    async function visitAsync(node, visitor) {
      const visitor_ = initVisitor(visitor);
      if (identity.isDocument(node)) {
        const cd = await visitAsync_(null, node.contents, visitor_, Object.freeze([node]));
        if (cd === REMOVE)
          node.contents = null;
      } else
        await visitAsync_(null, node, visitor_, Object.freeze([]));
    }
    __name(visitAsync, "visitAsync");
    visitAsync.BREAK = BREAK;
    visitAsync.SKIP = SKIP;
    visitAsync.REMOVE = REMOVE;
    async function visitAsync_(key, node, visitor, path10) {
      const ctrl = await callVisitor(key, node, visitor, path10);
      if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
        replaceNode(key, path10, ctrl);
        return visitAsync_(key, ctrl, visitor, path10);
      }
      if (typeof ctrl !== "symbol") {
        if (identity.isCollection(node)) {
          path10 = Object.freeze(path10.concat(node));
          for (let i = 0; i < node.items.length; ++i) {
            const ci = await visitAsync_(i, node.items[i], visitor, path10);
            if (typeof ci === "number")
              i = ci - 1;
            else if (ci === BREAK)
              return BREAK;
            else if (ci === REMOVE) {
              node.items.splice(i, 1);
              i -= 1;
            }
          }
        } else if (identity.isPair(node)) {
          path10 = Object.freeze(path10.concat(node));
          const ck = await visitAsync_("key", node.key, visitor, path10);
          if (ck === BREAK)
            return BREAK;
          else if (ck === REMOVE)
            node.key = null;
          const cv = await visitAsync_("value", node.value, visitor, path10);
          if (cv === BREAK)
            return BREAK;
          else if (cv === REMOVE)
            node.value = null;
        }
      }
      return ctrl;
    }
    __name(visitAsync_, "visitAsync_");
    function initVisitor(visitor) {
      if (typeof visitor === "object" && (visitor.Collection || visitor.Node || visitor.Value)) {
        return Object.assign({
          Alias: visitor.Node,
          Map: visitor.Node,
          Scalar: visitor.Node,
          Seq: visitor.Node
        }, visitor.Value && {
          Map: visitor.Value,
          Scalar: visitor.Value,
          Seq: visitor.Value
        }, visitor.Collection && {
          Map: visitor.Collection,
          Seq: visitor.Collection
        }, visitor);
      }
      return visitor;
    }
    __name(initVisitor, "initVisitor");
    function callVisitor(key, node, visitor, path10) {
      if (typeof visitor === "function")
        return visitor(key, node, path10);
      if (identity.isMap(node))
        return visitor.Map?.(key, node, path10);
      if (identity.isSeq(node))
        return visitor.Seq?.(key, node, path10);
      if (identity.isPair(node))
        return visitor.Pair?.(key, node, path10);
      if (identity.isScalar(node))
        return visitor.Scalar?.(key, node, path10);
      if (identity.isAlias(node))
        return visitor.Alias?.(key, node, path10);
      return void 0;
    }
    __name(callVisitor, "callVisitor");
    function replaceNode(key, path10, node) {
      const parent = path10[path10.length - 1];
      if (identity.isCollection(parent)) {
        parent.items[key] = node;
      } else if (identity.isPair(parent)) {
        if (key === "key")
          parent.key = node;
        else
          parent.value = node;
      } else if (identity.isDocument(parent)) {
        parent.contents = node;
      } else {
        const pt = identity.isAlias(parent) ? "alias" : "scalar";
        throw new Error(`Cannot replace node with ${pt} parent`);
      }
    }
    __name(replaceNode, "replaceNode");
    exports.visit = visit;
    exports.visitAsync = visitAsync;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/doc/directives.js
var require_directives = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/doc/directives.js"(exports) {
    "use strict";
    var identity = require_identity();
    var visit = require_visit();
    var escapeChars = {
      "!": "%21",
      ",": "%2C",
      "[": "%5B",
      "]": "%5D",
      "{": "%7B",
      "}": "%7D"
    };
    var escapeTagName = /* @__PURE__ */ __name((tn) => tn.replace(/[!,[\]{}]/g, (ch) => escapeChars[ch]), "escapeTagName");
    var Directives = class _Directives {
      static {
        __name(this, "Directives");
      }
      constructor(yaml, tags) {
        this.docStart = null;
        this.docEnd = false;
        this.yaml = Object.assign({}, _Directives.defaultYaml, yaml);
        this.tags = Object.assign({}, _Directives.defaultTags, tags);
      }
      clone() {
        const copy = new _Directives(this.yaml, this.tags);
        copy.docStart = this.docStart;
        return copy;
      }
      /**
       * During parsing, get a Directives instance for the current document and
       * update the stream state according to the current version's spec.
       */
      atDocument() {
        const res = new _Directives(this.yaml, this.tags);
        switch (this.yaml.version) {
          case "1.1":
            this.atNextDocument = true;
            break;
          case "1.2":
            this.atNextDocument = false;
            this.yaml = {
              explicit: _Directives.defaultYaml.explicit,
              version: "1.2"
            };
            this.tags = Object.assign({}, _Directives.defaultTags);
            break;
        }
        return res;
      }
      /**
       * @param onError - May be called even if the action was successful
       * @returns `true` on success
       */
      add(line, onError) {
        if (this.atNextDocument) {
          this.yaml = { explicit: _Directives.defaultYaml.explicit, version: "1.1" };
          this.tags = Object.assign({}, _Directives.defaultTags);
          this.atNextDocument = false;
        }
        const parts = line.trim().split(/[ \t]+/);
        const name = parts.shift();
        switch (name) {
          case "%TAG": {
            if (parts.length !== 2) {
              onError(0, "%TAG directive should contain exactly two parts");
              if (parts.length < 2)
                return false;
            }
            const [handle, prefix] = parts;
            this.tags[handle] = prefix;
            return true;
          }
          case "%YAML": {
            this.yaml.explicit = true;
            if (parts.length !== 1) {
              onError(0, "%YAML directive should contain exactly one part");
              return false;
            }
            const [version] = parts;
            if (version === "1.1" || version === "1.2") {
              this.yaml.version = version;
              return true;
            } else {
              const isValid = /^\d+\.\d+$/.test(version);
              onError(6, `Unsupported YAML version ${version}`, isValid);
              return false;
            }
          }
          default:
            onError(0, `Unknown directive ${name}`, true);
            return false;
        }
      }
      /**
       * Resolves a tag, matching handles to those defined in %TAG directives.
       *
       * @returns Resolved tag, which may also be the non-specific tag `'!'` or a
       *   `'!local'` tag, or `null` if unresolvable.
       */
      tagName(source, onError) {
        if (source === "!")
          return "!";
        if (source[0] !== "!") {
          onError(`Not a valid tag: ${source}`);
          return null;
        }
        if (source[1] === "<") {
          const verbatim = source.slice(2, -1);
          if (verbatim === "!" || verbatim === "!!") {
            onError(`Verbatim tags aren't resolved, so ${source} is invalid.`);
            return null;
          }
          if (source[source.length - 1] !== ">")
            onError("Verbatim tags must end with a >");
          return verbatim;
        }
        const [, handle, suffix] = source.match(/^(.*!)([^!]*)$/s);
        if (!suffix)
          onError(`The ${source} tag has no suffix`);
        const prefix = this.tags[handle];
        if (prefix) {
          try {
            return prefix + decodeURIComponent(suffix);
          } catch (error) {
            onError(String(error));
            return null;
          }
        }
        if (handle === "!")
          return source;
        onError(`Could not resolve tag: ${source}`);
        return null;
      }
      /**
       * Given a fully resolved tag, returns its printable string form,
       * taking into account current tag prefixes and defaults.
       */
      tagString(tag) {
        for (const [handle, prefix] of Object.entries(this.tags)) {
          if (tag.startsWith(prefix))
            return handle + escapeTagName(tag.substring(prefix.length));
        }
        return tag[0] === "!" ? tag : `!<${tag}>`;
      }
      toString(doc) {
        const lines = this.yaml.explicit ? [`%YAML ${this.yaml.version || "1.2"}`] : [];
        const tagEntries = Object.entries(this.tags);
        let tagNames;
        if (doc && tagEntries.length > 0 && identity.isNode(doc.contents)) {
          const tags = {};
          visit.visit(doc.contents, (_key, node) => {
            if (identity.isNode(node) && node.tag)
              tags[node.tag] = true;
          });
          tagNames = Object.keys(tags);
        } else
          tagNames = [];
        for (const [handle, prefix] of tagEntries) {
          if (handle === "!!" && prefix === "tag:yaml.org,2002:")
            continue;
          if (!doc || tagNames.some((tn) => tn.startsWith(prefix)))
            lines.push(`%TAG ${handle} ${prefix}`);
        }
        return lines.join("\n");
      }
    };
    Directives.defaultYaml = { explicit: false, version: "1.2" };
    Directives.defaultTags = { "!!": "tag:yaml.org,2002:" };
    exports.Directives = Directives;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/doc/anchors.js
var require_anchors = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/doc/anchors.js"(exports) {
    "use strict";
    var identity = require_identity();
    var visit = require_visit();
    function anchorIsValid(anchor) {
      if (/[\x00-\x19\s,[\]{}]/.test(anchor)) {
        const sa = JSON.stringify(anchor);
        const msg = `Anchor must not contain whitespace or control characters: ${sa}`;
        throw new Error(msg);
      }
      return true;
    }
    __name(anchorIsValid, "anchorIsValid");
    function anchorNames(root) {
      const anchors = /* @__PURE__ */ new Set();
      visit.visit(root, {
        Value(_key, node) {
          if (node.anchor)
            anchors.add(node.anchor);
        }
      });
      return anchors;
    }
    __name(anchorNames, "anchorNames");
    function findNewAnchor(prefix, exclude) {
      for (let i = 1; true; ++i) {
        const name = `${prefix}${i}`;
        if (!exclude.has(name))
          return name;
      }
    }
    __name(findNewAnchor, "findNewAnchor");
    function createNodeAnchors(doc, prefix) {
      const aliasObjects = [];
      const sourceObjects = /* @__PURE__ */ new Map();
      let prevAnchors = null;
      return {
        onAnchor: /* @__PURE__ */ __name((source) => {
          aliasObjects.push(source);
          prevAnchors ?? (prevAnchors = anchorNames(doc));
          const anchor = findNewAnchor(prefix, prevAnchors);
          prevAnchors.add(anchor);
          return anchor;
        }, "onAnchor"),
        /**
         * With circular references, the source node is only resolved after all
         * of its child nodes are. This is why anchors are set only after all of
         * the nodes have been created.
         */
        setAnchors: /* @__PURE__ */ __name(() => {
          for (const source of aliasObjects) {
            const ref = sourceObjects.get(source);
            if (typeof ref === "object" && ref.anchor && (identity.isScalar(ref.node) || identity.isCollection(ref.node))) {
              ref.node.anchor = ref.anchor;
            } else {
              const error = new Error("Failed to resolve repeated object (this should not happen)");
              error.source = source;
              throw error;
            }
          }
        }, "setAnchors"),
        sourceObjects
      };
    }
    __name(createNodeAnchors, "createNodeAnchors");
    exports.anchorIsValid = anchorIsValid;
    exports.anchorNames = anchorNames;
    exports.createNodeAnchors = createNodeAnchors;
    exports.findNewAnchor = findNewAnchor;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/doc/applyReviver.js
var require_applyReviver = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/doc/applyReviver.js"(exports) {
    "use strict";
    function applyReviver(reviver, obj, key, val) {
      if (val && typeof val === "object") {
        if (Array.isArray(val)) {
          for (let i = 0, len = val.length; i < len; ++i) {
            const v0 = val[i];
            const v1 = applyReviver(reviver, val, String(i), v0);
            if (v1 === void 0)
              delete val[i];
            else if (v1 !== v0)
              val[i] = v1;
          }
        } else if (val instanceof Map) {
          for (const k of Array.from(val.keys())) {
            const v0 = val.get(k);
            const v1 = applyReviver(reviver, val, k, v0);
            if (v1 === void 0)
              val.delete(k);
            else if (v1 !== v0)
              val.set(k, v1);
          }
        } else if (val instanceof Set) {
          for (const v0 of Array.from(val)) {
            const v1 = applyReviver(reviver, val, v0, v0);
            if (v1 === void 0)
              val.delete(v0);
            else if (v1 !== v0) {
              val.delete(v0);
              val.add(v1);
            }
          }
        } else {
          for (const [k, v0] of Object.entries(val)) {
            const v1 = applyReviver(reviver, val, k, v0);
            if (v1 === void 0)
              delete val[k];
            else if (v1 !== v0)
              val[k] = v1;
          }
        }
      }
      return reviver.call(obj, key, val);
    }
    __name(applyReviver, "applyReviver");
    exports.applyReviver = applyReviver;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/toJS.js
var require_toJS = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/toJS.js"(exports) {
    "use strict";
    var identity = require_identity();
    function toJS(value, arg, ctx) {
      if (Array.isArray(value))
        return value.map((v, i) => toJS(v, String(i), ctx));
      if (value && typeof value.toJSON === "function") {
        if (!ctx || !identity.hasAnchor(value))
          return value.toJSON(arg, ctx);
        const data = { aliasCount: 0, count: 1, res: void 0 };
        ctx.anchors.set(value, data);
        ctx.onCreate = (res2) => {
          data.res = res2;
          delete ctx.onCreate;
        };
        const res = value.toJSON(arg, ctx);
        if (ctx.onCreate)
          ctx.onCreate(res);
        return res;
      }
      if (typeof value === "bigint" && !ctx?.keep)
        return Number(value);
      return value;
    }
    __name(toJS, "toJS");
    exports.toJS = toJS;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/Node.js
var require_Node = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/Node.js"(exports) {
    "use strict";
    var applyReviver = require_applyReviver();
    var identity = require_identity();
    var toJS = require_toJS();
    var NodeBase = class {
      static {
        __name(this, "NodeBase");
      }
      constructor(type) {
        Object.defineProperty(this, identity.NODE_TYPE, { value: type });
      }
      /** Create a copy of this node.  */
      clone() {
        const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
        if (this.range)
          copy.range = this.range.slice();
        return copy;
      }
      /** A plain JavaScript representation of this node. */
      toJS(doc, { mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
        if (!identity.isDocument(doc))
          throw new TypeError("A document argument is required");
        const ctx = {
          anchors: /* @__PURE__ */ new Map(),
          doc,
          keep: true,
          mapAsMap: mapAsMap === true,
          mapKeyWarned: false,
          maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
        };
        const res = toJS.toJS(this, "", ctx);
        if (typeof onAnchor === "function")
          for (const { count, res: res2 } of ctx.anchors.values())
            onAnchor(res2, count);
        return typeof reviver === "function" ? applyReviver.applyReviver(reviver, { "": res }, "", res) : res;
      }
    };
    exports.NodeBase = NodeBase;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/Alias.js
var require_Alias = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/Alias.js"(exports) {
    "use strict";
    var anchors = require_anchors();
    var visit = require_visit();
    var identity = require_identity();
    var Node = require_Node();
    var toJS = require_toJS();
    var Alias = class extends Node.NodeBase {
      static {
        __name(this, "Alias");
      }
      constructor(source) {
        super(identity.ALIAS);
        this.source = source;
        Object.defineProperty(this, "tag", {
          set() {
            throw new Error("Alias nodes cannot have tags");
          }
        });
      }
      /**
       * Resolve the value of this alias within `doc`, finding the last
       * instance of the `source` anchor before this node.
       */
      resolve(doc, ctx) {
        if (ctx?.maxAliasCount === 0)
          throw new ReferenceError("Alias resolution is disabled");
        let nodes;
        if (ctx?.aliasResolveCache) {
          nodes = ctx.aliasResolveCache;
        } else {
          nodes = [];
          visit.visit(doc, {
            Node: /* @__PURE__ */ __name((_key, node) => {
              if (identity.isAlias(node) || identity.hasAnchor(node))
                nodes.push(node);
            }, "Node")
          });
          if (ctx)
            ctx.aliasResolveCache = nodes;
        }
        let found = void 0;
        for (const node of nodes) {
          if (node === this)
            break;
          if (node.anchor === this.source)
            found = node;
        }
        if (found && ctx) {
          const { anchors: anchors2, doc: doc2, maxAliasCount } = ctx;
          let data = anchors2.get(found);
          if (!data) {
            toJS.toJS(found, null, ctx);
            data = anchors2.get(found);
          }
          if (data?.res === void 0) {
            const msg = "This should not happen: Alias anchor was not resolved?";
            throw new ReferenceError(msg);
          }
          if (maxAliasCount >= 0) {
            data.count += 1;
            if (data.aliasCount === 0)
              data.aliasCount = getAliasCount(doc2, found, anchors2);
            if (data.count * data.aliasCount > maxAliasCount) {
              const msg = "Excessive alias count indicates a resource exhaustion attack";
              throw new ReferenceError(msg);
            }
          }
        }
        return found;
      }
      toJSON(_arg, ctx) {
        if (!ctx)
          return { source: this.source };
        const source = this.resolve(ctx.doc, ctx);
        if (!source) {
          const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
          throw new ReferenceError(msg);
        }
        return ctx.anchors.get(source).res;
      }
      toString(ctx, _onComment, _onChompKeep) {
        const src = `*${this.source}`;
        if (ctx) {
          anchors.anchorIsValid(this.source);
          if (ctx.options.verifyAliasOrder && !ctx.anchors.has(this.source)) {
            const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
            throw new Error(msg);
          }
          if (ctx.implicitKey)
            return `${src} `;
        }
        return src;
      }
    };
    function getAliasCount(doc, node, anchors2) {
      if (identity.isAlias(node)) {
        const source = node.resolve(doc);
        const anchor = anchors2 && source && anchors2.get(source);
        return anchor ? anchor.count * anchor.aliasCount : 0;
      } else if (identity.isCollection(node)) {
        let count = 0;
        for (const item of node.items) {
          const c = getAliasCount(doc, item, anchors2);
          if (c > count)
            count = c;
        }
        return count;
      } else if (identity.isPair(node)) {
        const kc = getAliasCount(doc, node.key, anchors2);
        const vc = getAliasCount(doc, node.value, anchors2);
        return Math.max(kc, vc);
      }
      return 1;
    }
    __name(getAliasCount, "getAliasCount");
    exports.Alias = Alias;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/Scalar.js
var require_Scalar = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/Scalar.js"(exports) {
    "use strict";
    var identity = require_identity();
    var Node = require_Node();
    var toJS = require_toJS();
    var isScalarValue = /* @__PURE__ */ __name((value) => !value || typeof value !== "function" && typeof value !== "object", "isScalarValue");
    var Scalar = class extends Node.NodeBase {
      static {
        __name(this, "Scalar");
      }
      constructor(value) {
        super(identity.SCALAR);
        this.value = value;
      }
      toJSON(arg, ctx) {
        return ctx?.keep ? this.value : toJS.toJS(this.value, arg, ctx);
      }
      toString() {
        return String(this.value);
      }
    };
    Scalar.BLOCK_FOLDED = "BLOCK_FOLDED";
    Scalar.BLOCK_LITERAL = "BLOCK_LITERAL";
    Scalar.PLAIN = "PLAIN";
    Scalar.QUOTE_DOUBLE = "QUOTE_DOUBLE";
    Scalar.QUOTE_SINGLE = "QUOTE_SINGLE";
    exports.Scalar = Scalar;
    exports.isScalarValue = isScalarValue;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/doc/createNode.js
var require_createNode = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/doc/createNode.js"(exports) {
    "use strict";
    var Alias = require_Alias();
    var identity = require_identity();
    var Scalar = require_Scalar();
    var defaultTagPrefix = "tag:yaml.org,2002:";
    function findTagObject(value, tagName, tags) {
      if (tagName) {
        const match = tags.filter((t) => t.tag === tagName);
        const tagObj = match.find((t) => !t.format) ?? match[0];
        if (!tagObj)
          throw new Error(`Tag ${tagName} not found`);
        return tagObj;
      }
      return tags.find((t) => t.identify?.(value) && !t.format);
    }
    __name(findTagObject, "findTagObject");
    function createNode(value, tagName, ctx) {
      if (identity.isDocument(value))
        value = value.contents;
      if (identity.isNode(value))
        return value;
      if (identity.isPair(value)) {
        const map2 = ctx.schema[identity.MAP].createNode?.(ctx.schema, null, ctx);
        map2.items.push(value);
        return map2;
      }
      if (value instanceof String || value instanceof Number || value instanceof Boolean || typeof BigInt !== "undefined" && value instanceof BigInt) {
        value = value.valueOf();
      }
      const { aliasDuplicateObjects, onAnchor, onTagObj, schema, sourceObjects } = ctx;
      let ref = void 0;
      if (aliasDuplicateObjects && value && typeof value === "object") {
        ref = sourceObjects.get(value);
        if (ref) {
          ref.anchor ?? (ref.anchor = onAnchor(value));
          return new Alias.Alias(ref.anchor);
        } else {
          ref = { anchor: null, node: null };
          sourceObjects.set(value, ref);
        }
      }
      if (tagName?.startsWith("!!"))
        tagName = defaultTagPrefix + tagName.slice(2);
      let tagObj = findTagObject(value, tagName, schema.tags);
      if (!tagObj) {
        if (value && typeof value.toJSON === "function") {
          value = value.toJSON();
        }
        if (!value || typeof value !== "object") {
          const node2 = new Scalar.Scalar(value);
          if (ref)
            ref.node = node2;
          return node2;
        }
        tagObj = value instanceof Map ? schema[identity.MAP] : Symbol.iterator in Object(value) ? schema[identity.SEQ] : schema[identity.MAP];
      }
      if (onTagObj) {
        onTagObj(tagObj);
        delete ctx.onTagObj;
      }
      const node = tagObj?.createNode ? tagObj.createNode(ctx.schema, value, ctx) : typeof tagObj?.nodeClass?.from === "function" ? tagObj.nodeClass.from(ctx.schema, value, ctx) : new Scalar.Scalar(value);
      if (tagName)
        node.tag = tagName;
      else if (!tagObj.default)
        node.tag = tagObj.tag;
      if (ref)
        ref.node = node;
      return node;
    }
    __name(createNode, "createNode");
    exports.createNode = createNode;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/Collection.js
var require_Collection = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/Collection.js"(exports) {
    "use strict";
    var createNode = require_createNode();
    var identity = require_identity();
    var Node = require_Node();
    function collectionFromPath(schema, path10, value) {
      let v = value;
      for (let i = path10.length - 1; i >= 0; --i) {
        const k = path10[i];
        if (typeof k === "number" && Number.isInteger(k) && k >= 0) {
          const a = [];
          a[k] = v;
          v = a;
        } else {
          v = /* @__PURE__ */ new Map([[k, v]]);
        }
      }
      return createNode.createNode(v, void 0, {
        aliasDuplicateObjects: false,
        keepUndefined: false,
        onAnchor: /* @__PURE__ */ __name(() => {
          throw new Error("This should not happen, please report a bug.");
        }, "onAnchor"),
        schema,
        sourceObjects: /* @__PURE__ */ new Map()
      });
    }
    __name(collectionFromPath, "collectionFromPath");
    var isEmptyPath = /* @__PURE__ */ __name((path10) => path10 == null || typeof path10 === "object" && !!path10[Symbol.iterator]().next().done, "isEmptyPath");
    var Collection = class extends Node.NodeBase {
      static {
        __name(this, "Collection");
      }
      constructor(type, schema) {
        super(type);
        Object.defineProperty(this, "schema", {
          value: schema,
          configurable: true,
          enumerable: false,
          writable: true
        });
      }
      /**
       * Create a copy of this collection.
       *
       * @param schema - If defined, overwrites the original's schema
       */
      clone(schema) {
        const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
        if (schema)
          copy.schema = schema;
        copy.items = copy.items.map((it) => identity.isNode(it) || identity.isPair(it) ? it.clone(schema) : it);
        if (this.range)
          copy.range = this.range.slice();
        return copy;
      }
      /**
       * Adds a value to the collection. For `!!map` and `!!omap` the value must
       * be a Pair instance or a `{ key, value }` object, which may not have a key
       * that already exists in the map.
       */
      addIn(path10, value) {
        if (isEmptyPath(path10))
          this.add(value);
        else {
          const [key, ...rest] = path10;
          const node = this.get(key, true);
          if (identity.isCollection(node))
            node.addIn(rest, value);
          else if (node === void 0 && this.schema)
            this.set(key, collectionFromPath(this.schema, rest, value));
          else
            throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
        }
      }
      /**
       * Removes a value from the collection.
       * @returns `true` if the item was found and removed.
       */
      deleteIn(path10) {
        const [key, ...rest] = path10;
        if (rest.length === 0)
          return this.delete(key);
        const node = this.get(key, true);
        if (identity.isCollection(node))
          return node.deleteIn(rest);
        else
          throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
      }
      /**
       * Returns item at `key`, or `undefined` if not found. By default unwraps
       * scalar values from their surrounding node; to disable set `keepScalar` to
       * `true` (collections are always returned intact).
       */
      getIn(path10, keepScalar) {
        const [key, ...rest] = path10;
        const node = this.get(key, true);
        if (rest.length === 0)
          return !keepScalar && identity.isScalar(node) ? node.value : node;
        else
          return identity.isCollection(node) ? node.getIn(rest, keepScalar) : void 0;
      }
      hasAllNullValues(allowScalar) {
        return this.items.every((node) => {
          if (!identity.isPair(node))
            return false;
          const n = node.value;
          return n == null || allowScalar && identity.isScalar(n) && n.value == null && !n.commentBefore && !n.comment && !n.tag;
        });
      }
      /**
       * Checks if the collection includes a value with the key `key`.
       */
      hasIn(path10) {
        const [key, ...rest] = path10;
        if (rest.length === 0)
          return this.has(key);
        const node = this.get(key, true);
        return identity.isCollection(node) ? node.hasIn(rest) : false;
      }
      /**
       * Sets a value in this collection. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       */
      setIn(path10, value) {
        const [key, ...rest] = path10;
        if (rest.length === 0) {
          this.set(key, value);
        } else {
          const node = this.get(key, true);
          if (identity.isCollection(node))
            node.setIn(rest, value);
          else if (node === void 0 && this.schema)
            this.set(key, collectionFromPath(this.schema, rest, value));
          else
            throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
        }
      }
    };
    exports.Collection = Collection;
    exports.collectionFromPath = collectionFromPath;
    exports.isEmptyPath = isEmptyPath;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyComment.js
var require_stringifyComment = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyComment.js"(exports) {
    "use strict";
    var stringifyComment = /* @__PURE__ */ __name((str) => str.replace(/^(?!$)(?: $)?/gm, "#"), "stringifyComment");
    function indentComment(comment, indent) {
      if (/^\n+$/.test(comment))
        return comment.substring(1);
      return indent ? comment.replace(/^(?! *$)/gm, indent) : comment;
    }
    __name(indentComment, "indentComment");
    var lineComment = /* @__PURE__ */ __name((str, indent, comment) => str.endsWith("\n") ? indentComment(comment, indent) : comment.includes("\n") ? "\n" + indentComment(comment, indent) : (str.endsWith(" ") ? "" : " ") + comment, "lineComment");
    exports.indentComment = indentComment;
    exports.lineComment = lineComment;
    exports.stringifyComment = stringifyComment;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/foldFlowLines.js
var require_foldFlowLines = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/foldFlowLines.js"(exports) {
    "use strict";
    var FOLD_FLOW = "flow";
    var FOLD_BLOCK = "block";
    var FOLD_QUOTED = "quoted";
    function foldFlowLines(text3, indent, mode = "flow", { indentAtStart, lineWidth = 80, minContentWidth = 20, onFold, onOverflow } = {}) {
      if (!lineWidth || lineWidth < 0)
        return text3;
      if (lineWidth < minContentWidth)
        minContentWidth = 0;
      const endStep = Math.max(1 + minContentWidth, 1 + lineWidth - indent.length);
      if (text3.length <= endStep)
        return text3;
      const folds = [];
      const escapedFolds = {};
      let end = lineWidth - indent.length;
      if (typeof indentAtStart === "number") {
        if (indentAtStart > lineWidth - Math.max(2, minContentWidth))
          folds.push(0);
        else
          end = lineWidth - indentAtStart;
      }
      let split = void 0;
      let prev = void 0;
      let overflow = false;
      let i = -1;
      let escStart = -1;
      let escEnd = -1;
      if (mode === FOLD_BLOCK) {
        i = consumeMoreIndentedLines(text3, i, indent.length);
        if (i !== -1)
          end = i + endStep;
      }
      for (let ch; ch = text3[i += 1]; ) {
        if (mode === FOLD_QUOTED && ch === "\\") {
          escStart = i;
          switch (text3[i + 1]) {
            case "x":
              i += 3;
              break;
            case "u":
              i += 5;
              break;
            case "U":
              i += 9;
              break;
            default:
              i += 1;
          }
          escEnd = i;
        }
        if (ch === "\n") {
          if (mode === FOLD_BLOCK)
            i = consumeMoreIndentedLines(text3, i, indent.length);
          end = i + indent.length + endStep;
          split = void 0;
        } else {
          if (ch === " " && prev && prev !== " " && prev !== "\n" && prev !== "	") {
            const next = text3[i + 1];
            if (next && next !== " " && next !== "\n" && next !== "	")
              split = i;
          }
          if (i >= end) {
            if (split) {
              folds.push(split);
              end = split + endStep;
              split = void 0;
            } else if (mode === FOLD_QUOTED) {
              while (prev === " " || prev === "	") {
                prev = ch;
                ch = text3[i += 1];
                overflow = true;
              }
              const j = i > escEnd + 1 ? i - 2 : escStart - 1;
              if (escapedFolds[j])
                return text3;
              folds.push(j);
              escapedFolds[j] = true;
              end = j + endStep;
              split = void 0;
            } else {
              overflow = true;
            }
          }
        }
        prev = ch;
      }
      if (overflow && onOverflow)
        onOverflow();
      if (folds.length === 0)
        return text3;
      if (onFold)
        onFold();
      let res = text3.slice(0, folds[0]);
      for (let i2 = 0; i2 < folds.length; ++i2) {
        const fold = folds[i2];
        const end2 = folds[i2 + 1] || text3.length;
        if (fold === 0)
          res = `
${indent}${text3.slice(0, end2)}`;
        else {
          if (mode === FOLD_QUOTED && escapedFolds[fold])
            res += `${text3[fold]}\\`;
          res += `
${indent}${text3.slice(fold + 1, end2)}`;
        }
      }
      return res;
    }
    __name(foldFlowLines, "foldFlowLines");
    function consumeMoreIndentedLines(text3, i, indent) {
      let end = i;
      let start = i + 1;
      let ch = text3[start];
      while (ch === " " || ch === "	") {
        if (i < start + indent) {
          ch = text3[++i];
        } else {
          do {
            ch = text3[++i];
          } while (ch && ch !== "\n");
          end = i;
          start = i + 1;
          ch = text3[start];
        }
      }
      return end;
    }
    __name(consumeMoreIndentedLines, "consumeMoreIndentedLines");
    exports.FOLD_BLOCK = FOLD_BLOCK;
    exports.FOLD_FLOW = FOLD_FLOW;
    exports.FOLD_QUOTED = FOLD_QUOTED;
    exports.foldFlowLines = foldFlowLines;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyString.js
var require_stringifyString = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyString.js"(exports) {
    "use strict";
    var Scalar = require_Scalar();
    var foldFlowLines = require_foldFlowLines();
    var getFoldOptions = /* @__PURE__ */ __name((ctx, isBlock) => ({
      indentAtStart: isBlock ? ctx.indent.length : ctx.indentAtStart,
      lineWidth: ctx.options.lineWidth,
      minContentWidth: ctx.options.minContentWidth
    }), "getFoldOptions");
    var containsDocumentMarker = /* @__PURE__ */ __name((str) => /^(%|---|\.\.\.)/m.test(str), "containsDocumentMarker");
    function lineLengthOverLimit(str, lineWidth, indentLength) {
      if (!lineWidth || lineWidth < 0)
        return false;
      const limit = lineWidth - indentLength;
      const strLen = str.length;
      if (strLen <= limit)
        return false;
      for (let i = 0, start = 0; i < strLen; ++i) {
        if (str[i] === "\n") {
          if (i - start > limit)
            return true;
          start = i + 1;
          if (strLen - start <= limit)
            return false;
        }
      }
      return true;
    }
    __name(lineLengthOverLimit, "lineLengthOverLimit");
    function doubleQuotedString(value, ctx) {
      const json = JSON.stringify(value);
      if (ctx.options.doubleQuotedAsJSON)
        return json;
      const { implicitKey } = ctx;
      const minMultiLineLength = ctx.options.doubleQuotedMinMultiLineLength;
      const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
      let str = "";
      let start = 0;
      for (let i = 0, ch = json[i]; ch; ch = json[++i]) {
        if (ch === " " && json[i + 1] === "\\" && json[i + 2] === "n") {
          str += json.slice(start, i) + "\\ ";
          i += 1;
          start = i;
          ch = "\\";
        }
        if (ch === "\\")
          switch (json[i + 1]) {
            case "u":
              {
                str += json.slice(start, i);
                const code = json.substr(i + 2, 4);
                switch (code) {
                  case "0000":
                    str += "\\0";
                    break;
                  case "0007":
                    str += "\\a";
                    break;
                  case "000b":
                    str += "\\v";
                    break;
                  case "001b":
                    str += "\\e";
                    break;
                  case "0085":
                    str += "\\N";
                    break;
                  case "00a0":
                    str += "\\_";
                    break;
                  case "2028":
                    str += "\\L";
                    break;
                  case "2029":
                    str += "\\P";
                    break;
                  default:
                    if (code.substr(0, 2) === "00")
                      str += "\\x" + code.substr(2);
                    else
                      str += json.substr(i, 6);
                }
                i += 5;
                start = i + 1;
              }
              break;
            case "n":
              if (implicitKey || json[i + 2] === '"' || json.length < minMultiLineLength) {
                i += 1;
              } else {
                str += json.slice(start, i) + "\n\n";
                while (json[i + 2] === "\\" && json[i + 3] === "n" && json[i + 4] !== '"') {
                  str += "\n";
                  i += 2;
                }
                str += indent;
                if (json[i + 2] === " ")
                  str += "\\";
                i += 1;
                start = i + 1;
              }
              break;
            default:
              i += 1;
          }
      }
      str = start ? str + json.slice(start) : json;
      return implicitKey ? str : foldFlowLines.foldFlowLines(str, indent, foldFlowLines.FOLD_QUOTED, getFoldOptions(ctx, false));
    }
    __name(doubleQuotedString, "doubleQuotedString");
    function singleQuotedString(value, ctx) {
      if (ctx.options.singleQuote === false || ctx.implicitKey && value.includes("\n") || /[ \t]\n|\n[ \t]/.test(value))
        return doubleQuotedString(value, ctx);
      const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
      const res = "'" + value.replace(/'/g, "''").replace(/\n+/g, `$&
${indent}`) + "'";
      return ctx.implicitKey ? res : foldFlowLines.foldFlowLines(res, indent, foldFlowLines.FOLD_FLOW, getFoldOptions(ctx, false));
    }
    __name(singleQuotedString, "singleQuotedString");
    function quotedString(value, ctx) {
      const { singleQuote } = ctx.options;
      let qs;
      if (singleQuote === false)
        qs = doubleQuotedString;
      else {
        const hasDouble = value.includes('"');
        const hasSingle = value.includes("'");
        if (hasDouble && !hasSingle)
          qs = singleQuotedString;
        else if (hasSingle && !hasDouble)
          qs = doubleQuotedString;
        else
          qs = singleQuote ? singleQuotedString : doubleQuotedString;
      }
      return qs(value, ctx);
    }
    __name(quotedString, "quotedString");
    var blockEndNewlines;
    try {
      blockEndNewlines = new RegExp("(^|(?<!\n))\n+(?!\n|$)", "g");
    } catch {
      blockEndNewlines = /\n+(?!\n|$)/g;
    }
    function blockString({ comment, type, value }, ctx, onComment, onChompKeep) {
      const { blockQuote, commentString, lineWidth } = ctx.options;
      if (!blockQuote || /\n[\t ]+$/.test(value)) {
        return quotedString(value, ctx);
      }
      const indent = ctx.indent || (ctx.forceBlockIndent || containsDocumentMarker(value) ? "  " : "");
      const literal = blockQuote === "literal" ? true : blockQuote === "folded" || type === Scalar.Scalar.BLOCK_FOLDED ? false : type === Scalar.Scalar.BLOCK_LITERAL ? true : !lineLengthOverLimit(value, lineWidth, indent.length);
      if (!value)
        return literal ? "|\n" : ">\n";
      let chomp;
      let endStart;
      for (endStart = value.length; endStart > 0; --endStart) {
        const ch = value[endStart - 1];
        if (ch !== "\n" && ch !== "	" && ch !== " ")
          break;
      }
      let end = value.substring(endStart);
      const endNlPos = end.indexOf("\n");
      if (endNlPos === -1) {
        chomp = "-";
      } else if (value === end || endNlPos !== end.length - 1) {
        chomp = "+";
        if (onChompKeep)
          onChompKeep();
      } else {
        chomp = "";
      }
      if (end) {
        value = value.slice(0, -end.length);
        if (end[end.length - 1] === "\n")
          end = end.slice(0, -1);
        end = end.replace(blockEndNewlines, `$&${indent}`);
      }
      let startWithSpace = false;
      let startEnd;
      let startNlPos = -1;
      for (startEnd = 0; startEnd < value.length; ++startEnd) {
        const ch = value[startEnd];
        if (ch === " ")
          startWithSpace = true;
        else if (ch === "\n")
          startNlPos = startEnd;
        else
          break;
      }
      let start = value.substring(0, startNlPos < startEnd ? startNlPos + 1 : startEnd);
      if (start) {
        value = value.substring(start.length);
        start = start.replace(/\n+/g, `$&${indent}`);
      }
      const indentSize = indent ? "2" : "1";
      let header = (startWithSpace ? indentSize : "") + chomp;
      if (comment) {
        header += " " + commentString(comment.replace(/ ?[\r\n]+/g, " "));
        if (onComment)
          onComment();
      }
      if (!literal) {
        const foldedValue = value.replace(/\n+/g, "\n$&").replace(/(?:^|\n)([\t ].*)(?:([\n\t ]*)\n(?![\n\t ]))?/g, "$1$2").replace(/\n+/g, `$&${indent}`);
        let literalFallback = false;
        const foldOptions = getFoldOptions(ctx, true);
        if (blockQuote !== "folded" && type !== Scalar.Scalar.BLOCK_FOLDED) {
          foldOptions.onOverflow = () => {
            literalFallback = true;
          };
        }
        const body = foldFlowLines.foldFlowLines(`${start}${foldedValue}${end}`, indent, foldFlowLines.FOLD_BLOCK, foldOptions);
        if (!literalFallback)
          return `>${header}
${indent}${body}`;
      }
      value = value.replace(/\n+/g, `$&${indent}`);
      return `|${header}
${indent}${start}${value}${end}`;
    }
    __name(blockString, "blockString");
    function plainString(item, ctx, onComment, onChompKeep) {
      const { type, value } = item;
      const { actualString, implicitKey, indent, indentStep, inFlow } = ctx;
      if (implicitKey && value.includes("\n") || inFlow && /[[\]{},]/.test(value)) {
        return quotedString(value, ctx);
      }
      if (/^[\n\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|[\n:][ \t]|[ \t]\n|[\n\t ]#|[\n\t :]$/.test(value)) {
        return implicitKey || inFlow || !value.includes("\n") ? quotedString(value, ctx) : blockString(item, ctx, onComment, onChompKeep);
      }
      if (!implicitKey && !inFlow && type !== Scalar.Scalar.PLAIN && value.includes("\n")) {
        return blockString(item, ctx, onComment, onChompKeep);
      }
      if (containsDocumentMarker(value)) {
        if (indent === "") {
          ctx.forceBlockIndent = true;
          return blockString(item, ctx, onComment, onChompKeep);
        } else if (implicitKey && indent === indentStep) {
          return quotedString(value, ctx);
        }
      }
      const str = value.replace(/\n+/g, `$&
${indent}`);
      if (actualString) {
        const test = /* @__PURE__ */ __name((tag) => tag.default && tag.tag !== "tag:yaml.org,2002:str" && tag.test?.test(str), "test");
        const { compat, tags } = ctx.doc.schema;
        if (tags.some(test) || compat?.some(test))
          return quotedString(value, ctx);
      }
      return implicitKey ? str : foldFlowLines.foldFlowLines(str, indent, foldFlowLines.FOLD_FLOW, getFoldOptions(ctx, false));
    }
    __name(plainString, "plainString");
    function stringifyString(item, ctx, onComment, onChompKeep) {
      const { implicitKey, inFlow } = ctx;
      const ss = typeof item.value === "string" ? item : Object.assign({}, item, { value: String(item.value) });
      let { type } = item;
      if (type !== Scalar.Scalar.QUOTE_DOUBLE) {
        if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u{D800}-\u{DFFF}]/u.test(ss.value))
          type = Scalar.Scalar.QUOTE_DOUBLE;
      }
      const _stringify = /* @__PURE__ */ __name((_type) => {
        switch (_type) {
          case Scalar.Scalar.BLOCK_FOLDED:
          case Scalar.Scalar.BLOCK_LITERAL:
            return implicitKey || inFlow ? quotedString(ss.value, ctx) : blockString(ss, ctx, onComment, onChompKeep);
          case Scalar.Scalar.QUOTE_DOUBLE:
            return doubleQuotedString(ss.value, ctx);
          case Scalar.Scalar.QUOTE_SINGLE:
            return singleQuotedString(ss.value, ctx);
          case Scalar.Scalar.PLAIN:
            return plainString(ss, ctx, onComment, onChompKeep);
          default:
            return null;
        }
      }, "_stringify");
      let res = _stringify(type);
      if (res === null) {
        const { defaultKeyType, defaultStringType } = ctx.options;
        const t = implicitKey && defaultKeyType || defaultStringType;
        res = _stringify(t);
        if (res === null)
          throw new Error(`Unsupported default string type ${t}`);
      }
      return res;
    }
    __name(stringifyString, "stringifyString");
    exports.stringifyString = stringifyString;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringify.js
var require_stringify = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringify.js"(exports) {
    "use strict";
    var anchors = require_anchors();
    var identity = require_identity();
    var stringifyComment = require_stringifyComment();
    var stringifyString = require_stringifyString();
    function createStringifyContext(doc, options) {
      const opt = Object.assign({
        blockQuote: true,
        commentString: stringifyComment.stringifyComment,
        defaultKeyType: null,
        defaultStringType: "PLAIN",
        directives: null,
        doubleQuotedAsJSON: false,
        doubleQuotedMinMultiLineLength: 40,
        falseStr: "false",
        flowCollectionPadding: true,
        indentSeq: true,
        lineWidth: 80,
        minContentWidth: 20,
        nullStr: "null",
        simpleKeys: false,
        singleQuote: null,
        trailingComma: false,
        trueStr: "true",
        verifyAliasOrder: true
      }, doc.schema.toStringOptions, options);
      let inFlow;
      switch (opt.collectionStyle) {
        case "block":
          inFlow = false;
          break;
        case "flow":
          inFlow = true;
          break;
        default:
          inFlow = null;
      }
      return {
        anchors: /* @__PURE__ */ new Set(),
        doc,
        flowCollectionPadding: opt.flowCollectionPadding ? " " : "",
        indent: "",
        indentStep: typeof opt.indent === "number" ? " ".repeat(opt.indent) : "  ",
        inFlow,
        options: opt
      };
    }
    __name(createStringifyContext, "createStringifyContext");
    function getTagObject(tags, item) {
      if (item.tag) {
        const match = tags.filter((t) => t.tag === item.tag);
        if (match.length > 0)
          return match.find((t) => t.format === item.format) ?? match[0];
      }
      let tagObj = void 0;
      let obj;
      if (identity.isScalar(item)) {
        obj = item.value;
        let match = tags.filter((t) => t.identify?.(obj));
        if (match.length > 1) {
          const testMatch = match.filter((t) => t.test);
          if (testMatch.length > 0)
            match = testMatch;
        }
        tagObj = match.find((t) => t.format === item.format) ?? match.find((t) => !t.format);
      } else {
        obj = item;
        tagObj = tags.find((t) => t.nodeClass && obj instanceof t.nodeClass);
      }
      if (!tagObj) {
        const name = obj?.constructor?.name ?? (obj === null ? "null" : typeof obj);
        throw new Error(`Tag not resolved for ${name} value`);
      }
      return tagObj;
    }
    __name(getTagObject, "getTagObject");
    function stringifyProps(node, tagObj, { anchors: anchors$1, doc }) {
      if (!doc.directives)
        return "";
      const props = [];
      const anchor = (identity.isScalar(node) || identity.isCollection(node)) && node.anchor;
      if (anchor && anchors.anchorIsValid(anchor)) {
        anchors$1.add(anchor);
        props.push(`&${anchor}`);
      }
      const tag = node.tag ?? (tagObj.default ? null : tagObj.tag);
      if (tag)
        props.push(doc.directives.tagString(tag));
      return props.join(" ");
    }
    __name(stringifyProps, "stringifyProps");
    function stringify(item, ctx, onComment, onChompKeep) {
      if (identity.isPair(item))
        return item.toString(ctx, onComment, onChompKeep);
      if (identity.isAlias(item)) {
        if (ctx.doc.directives)
          return item.toString(ctx);
        if (ctx.resolvedAliases?.has(item)) {
          throw new TypeError(`Cannot stringify circular structure without alias nodes`);
        } else {
          if (ctx.resolvedAliases)
            ctx.resolvedAliases.add(item);
          else
            ctx.resolvedAliases = /* @__PURE__ */ new Set([item]);
          item = item.resolve(ctx.doc);
        }
      }
      let tagObj = void 0;
      const node = identity.isNode(item) ? item : ctx.doc.createNode(item, { onTagObj: /* @__PURE__ */ __name((o) => tagObj = o, "onTagObj") });
      tagObj ?? (tagObj = getTagObject(ctx.doc.schema.tags, node));
      const props = stringifyProps(node, tagObj, ctx);
      if (props.length > 0)
        ctx.indentAtStart = (ctx.indentAtStart ?? 0) + props.length + 1;
      const str = typeof tagObj.stringify === "function" ? tagObj.stringify(node, ctx, onComment, onChompKeep) : identity.isScalar(node) ? stringifyString.stringifyString(node, ctx, onComment, onChompKeep) : node.toString(ctx, onComment, onChompKeep);
      if (!props)
        return str;
      return identity.isScalar(node) || str[0] === "{" || str[0] === "[" ? `${props} ${str}` : `${props}
${ctx.indent}${str}`;
    }
    __name(stringify, "stringify");
    exports.createStringifyContext = createStringifyContext;
    exports.stringify = stringify;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyPair.js
var require_stringifyPair = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyPair.js"(exports) {
    "use strict";
    var identity = require_identity();
    var Scalar = require_Scalar();
    var stringify = require_stringify();
    var stringifyComment = require_stringifyComment();
    function stringifyPair({ key, value }, ctx, onComment, onChompKeep) {
      const { allNullValues, doc, indent, indentStep, options: { commentString, indentSeq, simpleKeys } } = ctx;
      let keyComment = identity.isNode(key) && key.comment || null;
      if (simpleKeys) {
        if (keyComment) {
          throw new Error("With simple keys, key nodes cannot have comments");
        }
        if (identity.isCollection(key) || !identity.isNode(key) && typeof key === "object") {
          const msg = "With simple keys, collection cannot be used as a key value";
          throw new Error(msg);
        }
      }
      let explicitKey = !simpleKeys && (!key || keyComment && value == null && !ctx.inFlow || identity.isCollection(key) || (identity.isScalar(key) ? key.type === Scalar.Scalar.BLOCK_FOLDED || key.type === Scalar.Scalar.BLOCK_LITERAL : typeof key === "object"));
      ctx = Object.assign({}, ctx, {
        allNullValues: false,
        implicitKey: !explicitKey && (simpleKeys || !allNullValues),
        indent: indent + indentStep
      });
      let keyCommentDone = false;
      let chompKeep = false;
      let str = stringify.stringify(key, ctx, () => keyCommentDone = true, () => chompKeep = true);
      if (!explicitKey && !ctx.inFlow && str.length > 1024) {
        if (simpleKeys)
          throw new Error("With simple keys, single line scalar must not span more than 1024 characters");
        explicitKey = true;
      }
      if (ctx.inFlow) {
        if (allNullValues || value == null) {
          if (keyCommentDone && onComment)
            onComment();
          return str === "" ? "?" : explicitKey ? `? ${str}` : str;
        }
      } else if (allNullValues && !simpleKeys || value == null && explicitKey) {
        str = `? ${str}`;
        if (keyComment && !keyCommentDone) {
          str += stringifyComment.lineComment(str, ctx.indent, commentString(keyComment));
        } else if (chompKeep && onChompKeep)
          onChompKeep();
        return str;
      }
      if (keyCommentDone)
        keyComment = null;
      if (explicitKey) {
        if (keyComment)
          str += stringifyComment.lineComment(str, ctx.indent, commentString(keyComment));
        str = `? ${str}
${indent}:`;
      } else {
        str = `${str}:`;
        if (keyComment)
          str += stringifyComment.lineComment(str, ctx.indent, commentString(keyComment));
      }
      let vsb, vcb, valueComment;
      if (identity.isNode(value)) {
        vsb = !!value.spaceBefore;
        vcb = value.commentBefore;
        valueComment = value.comment;
      } else {
        vsb = false;
        vcb = null;
        valueComment = null;
        if (value && typeof value === "object")
          value = doc.createNode(value);
      }
      ctx.implicitKey = false;
      if (!explicitKey && !keyComment && identity.isScalar(value))
        ctx.indentAtStart = str.length + 1;
      chompKeep = false;
      if (!indentSeq && indentStep.length >= 2 && !ctx.inFlow && !explicitKey && identity.isSeq(value) && !value.flow && !value.tag && !value.anchor) {
        ctx.indent = ctx.indent.substring(2);
      }
      let valueCommentDone = false;
      const valueStr = stringify.stringify(value, ctx, () => valueCommentDone = true, () => chompKeep = true);
      let ws = " ";
      if (keyComment || vsb || vcb) {
        ws = vsb ? "\n" : "";
        if (vcb) {
          const cs = commentString(vcb);
          ws += `
${stringifyComment.indentComment(cs, ctx.indent)}`;
        }
        if (valueStr === "" && !ctx.inFlow) {
          if (ws === "\n" && valueComment)
            ws = "\n\n";
        } else {
          ws += `
${ctx.indent}`;
        }
      } else if (!explicitKey && identity.isCollection(value)) {
        const vs0 = valueStr[0];
        const nl0 = valueStr.indexOf("\n");
        const hasNewline = nl0 !== -1;
        const flow = ctx.inFlow ?? value.flow ?? value.items.length === 0;
        if (hasNewline || !flow) {
          let hasPropsLine = false;
          if (hasNewline && (vs0 === "&" || vs0 === "!")) {
            let sp0 = valueStr.indexOf(" ");
            if (vs0 === "&" && sp0 !== -1 && sp0 < nl0 && valueStr[sp0 + 1] === "!") {
              sp0 = valueStr.indexOf(" ", sp0 + 1);
            }
            if (sp0 === -1 || nl0 < sp0)
              hasPropsLine = true;
          }
          if (!hasPropsLine)
            ws = `
${ctx.indent}`;
        }
      } else if (valueStr === "" || valueStr[0] === "\n") {
        ws = "";
      }
      str += ws + valueStr;
      if (ctx.inFlow) {
        if (valueCommentDone && onComment)
          onComment();
      } else if (valueComment && !valueCommentDone) {
        str += stringifyComment.lineComment(str, ctx.indent, commentString(valueComment));
      } else if (chompKeep && onChompKeep) {
        onChompKeep();
      }
      return str;
    }
    __name(stringifyPair, "stringifyPair");
    exports.stringifyPair = stringifyPair;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/log.js
var require_log = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/log.js"(exports) {
    "use strict";
    var node_process = __require("process");
    function debug(logLevel, ...messages) {
      if (logLevel === "debug")
        console.log(...messages);
    }
    __name(debug, "debug");
    function warn(logLevel, warning) {
      if (logLevel === "debug" || logLevel === "warn") {
        if (typeof node_process.emitWarning === "function")
          node_process.emitWarning(warning);
        else
          console.warn(warning);
      }
    }
    __name(warn, "warn");
    exports.debug = debug;
    exports.warn = warn;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/merge.js
var require_merge = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/merge.js"(exports) {
    "use strict";
    var identity = require_identity();
    var Scalar = require_Scalar();
    var MERGE_KEY = "<<";
    var merge = {
      identify: /* @__PURE__ */ __name((value) => value === MERGE_KEY || typeof value === "symbol" && value.description === MERGE_KEY, "identify"),
      default: "key",
      tag: "tag:yaml.org,2002:merge",
      test: /^<<$/,
      resolve: /* @__PURE__ */ __name(() => Object.assign(new Scalar.Scalar(Symbol(MERGE_KEY)), {
        addToJSMap: addMergeToJSMap
      }), "resolve"),
      stringify: /* @__PURE__ */ __name(() => MERGE_KEY, "stringify")
    };
    var isMergeKey = /* @__PURE__ */ __name((ctx, key) => (merge.identify(key) || identity.isScalar(key) && (!key.type || key.type === Scalar.Scalar.PLAIN) && merge.identify(key.value)) && ctx?.doc.schema.tags.some((tag) => tag.tag === merge.tag && tag.default), "isMergeKey");
    function addMergeToJSMap(ctx, map2, value) {
      const source = resolveAliasValue(ctx, value);
      if (identity.isSeq(source))
        for (const it of source.items)
          mergeValue(ctx, map2, it);
      else if (Array.isArray(source))
        for (const it of source)
          mergeValue(ctx, map2, it);
      else
        mergeValue(ctx, map2, source);
    }
    __name(addMergeToJSMap, "addMergeToJSMap");
    function mergeValue(ctx, map2, value) {
      const source = resolveAliasValue(ctx, value);
      if (!identity.isMap(source))
        throw new Error("Merge sources must be maps or map aliases");
      const srcMap = source.toJSON(null, ctx, Map);
      for (const [key, value2] of srcMap) {
        if (map2 instanceof Map) {
          if (!map2.has(key))
            map2.set(key, value2);
        } else if (map2 instanceof Set) {
          map2.add(key);
        } else if (!Object.prototype.hasOwnProperty.call(map2, key)) {
          Object.defineProperty(map2, key, {
            value: value2,
            writable: true,
            enumerable: true,
            configurable: true
          });
        }
      }
      return map2;
    }
    __name(mergeValue, "mergeValue");
    function resolveAliasValue(ctx, value) {
      return ctx && identity.isAlias(value) ? value.resolve(ctx.doc, ctx) : value;
    }
    __name(resolveAliasValue, "resolveAliasValue");
    exports.addMergeToJSMap = addMergeToJSMap;
    exports.isMergeKey = isMergeKey;
    exports.merge = merge;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/addPairToJSMap.js
var require_addPairToJSMap = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/addPairToJSMap.js"(exports) {
    "use strict";
    var log = require_log();
    var merge = require_merge();
    var stringify = require_stringify();
    var identity = require_identity();
    var toJS = require_toJS();
    function addPairToJSMap(ctx, map2, { key, value }) {
      if (identity.isNode(key) && key.addToJSMap)
        key.addToJSMap(ctx, map2, value);
      else if (merge.isMergeKey(ctx, key))
        merge.addMergeToJSMap(ctx, map2, value);
      else {
        const jsKey = toJS.toJS(key, "", ctx);
        if (map2 instanceof Map) {
          map2.set(jsKey, toJS.toJS(value, jsKey, ctx));
        } else if (map2 instanceof Set) {
          map2.add(jsKey);
        } else {
          const stringKey = stringifyKey(key, jsKey, ctx);
          const jsValue = toJS.toJS(value, stringKey, ctx);
          if (stringKey in map2)
            Object.defineProperty(map2, stringKey, {
              value: jsValue,
              writable: true,
              enumerable: true,
              configurable: true
            });
          else
            map2[stringKey] = jsValue;
        }
      }
      return map2;
    }
    __name(addPairToJSMap, "addPairToJSMap");
    function stringifyKey(key, jsKey, ctx) {
      if (jsKey === null)
        return "";
      if (typeof jsKey !== "object")
        return String(jsKey);
      if (identity.isNode(key) && ctx?.doc) {
        const strCtx = stringify.createStringifyContext(ctx.doc, {});
        strCtx.anchors = /* @__PURE__ */ new Set();
        for (const node of ctx.anchors.keys())
          strCtx.anchors.add(node.anchor);
        strCtx.inFlow = true;
        strCtx.inStringifyKey = true;
        const strKey = key.toString(strCtx);
        if (!ctx.mapKeyWarned) {
          let jsonStr = JSON.stringify(strKey);
          if (jsonStr.length > 40)
            jsonStr = jsonStr.substring(0, 36) + '..."';
          log.warn(ctx.doc.options.logLevel, `Keys with collection values will be stringified due to JS Object restrictions: ${jsonStr}. Set mapAsMap: true to use object keys.`);
          ctx.mapKeyWarned = true;
        }
        return strKey;
      }
      return JSON.stringify(jsKey);
    }
    __name(stringifyKey, "stringifyKey");
    exports.addPairToJSMap = addPairToJSMap;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/Pair.js
var require_Pair = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/Pair.js"(exports) {
    "use strict";
    var createNode = require_createNode();
    var stringifyPair = require_stringifyPair();
    var addPairToJSMap = require_addPairToJSMap();
    var identity = require_identity();
    function createPair(key, value, ctx) {
      const k = createNode.createNode(key, void 0, ctx);
      const v = createNode.createNode(value, void 0, ctx);
      return new Pair(k, v);
    }
    __name(createPair, "createPair");
    var Pair = class _Pair {
      static {
        __name(this, "Pair");
      }
      constructor(key, value = null) {
        Object.defineProperty(this, identity.NODE_TYPE, { value: identity.PAIR });
        this.key = key;
        this.value = value;
      }
      clone(schema) {
        let { key, value } = this;
        if (identity.isNode(key))
          key = key.clone(schema);
        if (identity.isNode(value))
          value = value.clone(schema);
        return new _Pair(key, value);
      }
      toJSON(_, ctx) {
        const pair = ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
        return addPairToJSMap.addPairToJSMap(ctx, pair, this);
      }
      toString(ctx, onComment, onChompKeep) {
        return ctx?.doc ? stringifyPair.stringifyPair(this, ctx, onComment, onChompKeep) : JSON.stringify(this);
      }
    };
    exports.Pair = Pair;
    exports.createPair = createPair;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyCollection.js
var require_stringifyCollection = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyCollection.js"(exports) {
    "use strict";
    var identity = require_identity();
    var stringify = require_stringify();
    var stringifyComment = require_stringifyComment();
    function stringifyCollection(collection, ctx, options) {
      const flow = ctx.inFlow ?? collection.flow;
      const stringify2 = flow ? stringifyFlowCollection : stringifyBlockCollection;
      return stringify2(collection, ctx, options);
    }
    __name(stringifyCollection, "stringifyCollection");
    function stringifyBlockCollection({ comment, items }, ctx, { blockItemPrefix, flowChars, itemIndent, onChompKeep, onComment }) {
      const { indent, options: { commentString } } = ctx;
      const itemCtx = Object.assign({}, ctx, { indent: itemIndent, type: null });
      let chompKeep = false;
      const lines = [];
      for (let i = 0; i < items.length; ++i) {
        const item = items[i];
        let comment2 = null;
        if (identity.isNode(item)) {
          if (!chompKeep && item.spaceBefore)
            lines.push("");
          addCommentBefore(ctx, lines, item.commentBefore, chompKeep);
          if (item.comment)
            comment2 = item.comment;
        } else if (identity.isPair(item)) {
          const ik = identity.isNode(item.key) ? item.key : null;
          if (ik) {
            if (!chompKeep && ik.spaceBefore)
              lines.push("");
            addCommentBefore(ctx, lines, ik.commentBefore, chompKeep);
          }
        }
        chompKeep = false;
        let str2 = stringify.stringify(item, itemCtx, () => comment2 = null, () => chompKeep = true);
        if (comment2)
          str2 += stringifyComment.lineComment(str2, itemIndent, commentString(comment2));
        if (chompKeep && comment2)
          chompKeep = false;
        lines.push(blockItemPrefix + str2);
      }
      let str;
      if (lines.length === 0) {
        str = flowChars.start + flowChars.end;
      } else {
        str = lines[0];
        for (let i = 1; i < lines.length; ++i) {
          const line = lines[i];
          str += line ? `
${indent}${line}` : "\n";
        }
      }
      if (comment) {
        str += "\n" + stringifyComment.indentComment(commentString(comment), indent);
        if (onComment)
          onComment();
      } else if (chompKeep && onChompKeep)
        onChompKeep();
      return str;
    }
    __name(stringifyBlockCollection, "stringifyBlockCollection");
    function stringifyFlowCollection({ items }, ctx, { flowChars, itemIndent }) {
      const { indent, indentStep, flowCollectionPadding: fcPadding, options: { commentString } } = ctx;
      itemIndent += indentStep;
      const itemCtx = Object.assign({}, ctx, {
        indent: itemIndent,
        inFlow: true,
        type: null
      });
      let reqNewline = false;
      let linesAtValue = 0;
      const lines = [];
      for (let i = 0; i < items.length; ++i) {
        const item = items[i];
        let comment = null;
        if (identity.isNode(item)) {
          if (item.spaceBefore)
            lines.push("");
          addCommentBefore(ctx, lines, item.commentBefore, false);
          if (item.comment)
            comment = item.comment;
        } else if (identity.isPair(item)) {
          const ik = identity.isNode(item.key) ? item.key : null;
          if (ik) {
            if (ik.spaceBefore)
              lines.push("");
            addCommentBefore(ctx, lines, ik.commentBefore, false);
            if (ik.comment)
              reqNewline = true;
          }
          const iv = identity.isNode(item.value) ? item.value : null;
          if (iv) {
            if (iv.comment)
              comment = iv.comment;
            if (iv.commentBefore)
              reqNewline = true;
          } else if (item.value == null && ik?.comment) {
            comment = ik.comment;
          }
        }
        if (comment)
          reqNewline = true;
        let str = stringify.stringify(item, itemCtx, () => comment = null);
        reqNewline || (reqNewline = lines.length > linesAtValue || str.includes("\n"));
        if (i < items.length - 1) {
          str += ",";
        } else if (ctx.options.trailingComma) {
          if (ctx.options.lineWidth > 0) {
            reqNewline || (reqNewline = lines.reduce((sum, line) => sum + line.length + 2, 2) + (str.length + 2) > ctx.options.lineWidth);
          }
          if (reqNewline) {
            str += ",";
          }
        }
        if (comment)
          str += stringifyComment.lineComment(str, itemIndent, commentString(comment));
        lines.push(str);
        linesAtValue = lines.length;
      }
      const { start, end } = flowChars;
      if (lines.length === 0) {
        return start + end;
      } else {
        if (!reqNewline) {
          const len = lines.reduce((sum, line) => sum + line.length + 2, 2);
          reqNewline = ctx.options.lineWidth > 0 && len > ctx.options.lineWidth;
        }
        if (reqNewline) {
          let str = start;
          for (const line of lines)
            str += line ? `
${indentStep}${indent}${line}` : "\n";
          return `${str}
${indent}${end}`;
        } else {
          return `${start}${fcPadding}${lines.join(" ")}${fcPadding}${end}`;
        }
      }
    }
    __name(stringifyFlowCollection, "stringifyFlowCollection");
    function addCommentBefore({ indent, options: { commentString } }, lines, comment, chompKeep) {
      if (comment && chompKeep)
        comment = comment.replace(/^\n+/, "");
      if (comment) {
        const ic = stringifyComment.indentComment(commentString(comment), indent);
        lines.push(ic.trimStart());
      }
    }
    __name(addCommentBefore, "addCommentBefore");
    exports.stringifyCollection = stringifyCollection;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/YAMLMap.js
var require_YAMLMap = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/YAMLMap.js"(exports) {
    "use strict";
    var stringifyCollection = require_stringifyCollection();
    var addPairToJSMap = require_addPairToJSMap();
    var Collection = require_Collection();
    var identity = require_identity();
    var Pair = require_Pair();
    var Scalar = require_Scalar();
    function findPair(items, key) {
      const k = identity.isScalar(key) ? key.value : key;
      for (const it of items) {
        if (identity.isPair(it)) {
          if (it.key === key || it.key === k)
            return it;
          if (identity.isScalar(it.key) && it.key.value === k)
            return it;
        }
      }
      return void 0;
    }
    __name(findPair, "findPair");
    var YAMLMap2 = class extends Collection.Collection {
      static {
        __name(this, "YAMLMap");
      }
      static get tagName() {
        return "tag:yaml.org,2002:map";
      }
      constructor(schema) {
        super(identity.MAP, schema);
        this.items = [];
      }
      /**
       * A generic collection parsing method that can be extended
       * to other node classes that inherit from YAMLMap
       */
      static from(schema, obj, ctx) {
        const { keepUndefined, replacer } = ctx;
        const map2 = new this(schema);
        const add = /* @__PURE__ */ __name((key, value) => {
          if (typeof replacer === "function")
            value = replacer.call(obj, key, value);
          else if (Array.isArray(replacer) && !replacer.includes(key))
            return;
          if (value !== void 0 || keepUndefined)
            map2.items.push(Pair.createPair(key, value, ctx));
        }, "add");
        if (obj instanceof Map) {
          for (const [key, value] of obj)
            add(key, value);
        } else if (obj && typeof obj === "object") {
          for (const key of Object.keys(obj))
            add(key, obj[key]);
        }
        if (typeof schema.sortMapEntries === "function") {
          map2.items.sort(schema.sortMapEntries);
        }
        return map2;
      }
      /**
       * Adds a value to the collection.
       *
       * @param overwrite - If not set `true`, using a key that is already in the
       *   collection will throw. Otherwise, overwrites the previous value.
       */
      add(pair, overwrite) {
        let _pair;
        if (identity.isPair(pair))
          _pair = pair;
        else if (!pair || typeof pair !== "object" || !("key" in pair)) {
          _pair = new Pair.Pair(pair, pair?.value);
        } else
          _pair = new Pair.Pair(pair.key, pair.value);
        const prev = findPair(this.items, _pair.key);
        const sortEntries = this.schema?.sortMapEntries;
        if (prev) {
          if (!overwrite)
            throw new Error(`Key ${_pair.key} already set`);
          if (identity.isScalar(prev.value) && Scalar.isScalarValue(_pair.value))
            prev.value.value = _pair.value;
          else
            prev.value = _pair.value;
        } else if (sortEntries) {
          const i = this.items.findIndex((item) => sortEntries(_pair, item) < 0);
          if (i === -1)
            this.items.push(_pair);
          else
            this.items.splice(i, 0, _pair);
        } else {
          this.items.push(_pair);
        }
      }
      delete(key) {
        const it = findPair(this.items, key);
        if (!it)
          return false;
        const del = this.items.splice(this.items.indexOf(it), 1);
        return del.length > 0;
      }
      get(key, keepScalar) {
        const it = findPair(this.items, key);
        const node = it?.value;
        return (!keepScalar && identity.isScalar(node) ? node.value : node) ?? void 0;
      }
      has(key) {
        return !!findPair(this.items, key);
      }
      set(key, value) {
        this.add(new Pair.Pair(key, value), true);
      }
      /**
       * @param ctx - Conversion context, originally set in Document#toJS()
       * @param {Class} Type - If set, forces the returned collection type
       * @returns Instance of Type, Map, or Object
       */
      toJSON(_, ctx, Type) {
        const map2 = Type ? new Type() : ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
        if (ctx?.onCreate)
          ctx.onCreate(map2);
        for (const item of this.items)
          addPairToJSMap.addPairToJSMap(ctx, map2, item);
        return map2;
      }
      toString(ctx, onComment, onChompKeep) {
        if (!ctx)
          return JSON.stringify(this);
        for (const item of this.items) {
          if (!identity.isPair(item))
            throw new Error(`Map items must all be pairs; found ${JSON.stringify(item)} instead`);
        }
        if (!ctx.allNullValues && this.hasAllNullValues(false))
          ctx = Object.assign({}, ctx, { allNullValues: true });
        return stringifyCollection.stringifyCollection(this, ctx, {
          blockItemPrefix: "",
          flowChars: { start: "{", end: "}" },
          itemIndent: ctx.indent || "",
          onChompKeep,
          onComment
        });
      }
    };
    exports.YAMLMap = YAMLMap2;
    exports.findPair = findPair;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/map.js
var require_map = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/map.js"(exports) {
    "use strict";
    var identity = require_identity();
    var YAMLMap2 = require_YAMLMap();
    var map2 = {
      collection: "map",
      default: true,
      nodeClass: YAMLMap2.YAMLMap,
      tag: "tag:yaml.org,2002:map",
      resolve(map3, onError) {
        if (!identity.isMap(map3))
          onError("Expected a mapping for this tag");
        return map3;
      },
      createNode: /* @__PURE__ */ __name((schema, obj, ctx) => YAMLMap2.YAMLMap.from(schema, obj, ctx), "createNode")
    };
    exports.map = map2;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/YAMLSeq.js
var require_YAMLSeq = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/nodes/YAMLSeq.js"(exports) {
    "use strict";
    var createNode = require_createNode();
    var stringifyCollection = require_stringifyCollection();
    var Collection = require_Collection();
    var identity = require_identity();
    var Scalar = require_Scalar();
    var toJS = require_toJS();
    var YAMLSeq2 = class extends Collection.Collection {
      static {
        __name(this, "YAMLSeq");
      }
      static get tagName() {
        return "tag:yaml.org,2002:seq";
      }
      constructor(schema) {
        super(identity.SEQ, schema);
        this.items = [];
      }
      add(value) {
        this.items.push(value);
      }
      /**
       * Removes a value from the collection.
       *
       * `key` must contain a representation of an integer for this to succeed.
       * It may be wrapped in a `Scalar`.
       *
       * @returns `true` if the item was found and removed.
       */
      delete(key) {
        const idx = asItemIndex(key);
        if (typeof idx !== "number")
          return false;
        const del = this.items.splice(idx, 1);
        return del.length > 0;
      }
      get(key, keepScalar) {
        const idx = asItemIndex(key);
        if (typeof idx !== "number")
          return void 0;
        const it = this.items[idx];
        return !keepScalar && identity.isScalar(it) ? it.value : it;
      }
      /**
       * Checks if the collection includes a value with the key `key`.
       *
       * `key` must contain a representation of an integer for this to succeed.
       * It may be wrapped in a `Scalar`.
       */
      has(key) {
        const idx = asItemIndex(key);
        return typeof idx === "number" && idx < this.items.length;
      }
      /**
       * Sets a value in this collection. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       *
       * If `key` does not contain a representation of an integer, this will throw.
       * It may be wrapped in a `Scalar`.
       */
      set(key, value) {
        const idx = asItemIndex(key);
        if (typeof idx !== "number")
          throw new Error(`Expected a valid index, not ${key}.`);
        const prev = this.items[idx];
        if (identity.isScalar(prev) && Scalar.isScalarValue(value))
          prev.value = value;
        else
          this.items[idx] = value;
      }
      toJSON(_, ctx) {
        const seq = [];
        if (ctx?.onCreate)
          ctx.onCreate(seq);
        let i = 0;
        for (const item of this.items)
          seq.push(toJS.toJS(item, String(i++), ctx));
        return seq;
      }
      toString(ctx, onComment, onChompKeep) {
        if (!ctx)
          return JSON.stringify(this);
        return stringifyCollection.stringifyCollection(this, ctx, {
          blockItemPrefix: "- ",
          flowChars: { start: "[", end: "]" },
          itemIndent: (ctx.indent || "") + "  ",
          onChompKeep,
          onComment
        });
      }
      static from(schema, obj, ctx) {
        const { replacer } = ctx;
        const seq = new this(schema);
        if (obj && Symbol.iterator in Object(obj)) {
          let i = 0;
          for (let it of obj) {
            if (typeof replacer === "function") {
              const key = obj instanceof Set ? it : String(i++);
              it = replacer.call(obj, key, it);
            }
            seq.items.push(createNode.createNode(it, void 0, ctx));
          }
        }
        return seq;
      }
    };
    function asItemIndex(key) {
      let idx = identity.isScalar(key) ? key.value : key;
      if (idx && typeof idx === "string")
        idx = Number(idx);
      return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 ? idx : null;
    }
    __name(asItemIndex, "asItemIndex");
    exports.YAMLSeq = YAMLSeq2;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/seq.js
var require_seq = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/seq.js"(exports) {
    "use strict";
    var identity = require_identity();
    var YAMLSeq2 = require_YAMLSeq();
    var seq = {
      collection: "seq",
      default: true,
      nodeClass: YAMLSeq2.YAMLSeq,
      tag: "tag:yaml.org,2002:seq",
      resolve(seq2, onError) {
        if (!identity.isSeq(seq2))
          onError("Expected a sequence for this tag");
        return seq2;
      },
      createNode: /* @__PURE__ */ __name((schema, obj, ctx) => YAMLSeq2.YAMLSeq.from(schema, obj, ctx), "createNode")
    };
    exports.seq = seq;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/string.js
var require_string = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/string.js"(exports) {
    "use strict";
    var stringifyString = require_stringifyString();
    var string = {
      identify: /* @__PURE__ */ __name((value) => typeof value === "string", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:str",
      resolve: /* @__PURE__ */ __name((str) => str, "resolve"),
      stringify(item, ctx, onComment, onChompKeep) {
        ctx = Object.assign({ actualString: true }, ctx);
        return stringifyString.stringifyString(item, ctx, onComment, onChompKeep);
      }
    };
    exports.string = string;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/null.js
var require_null = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/null.js"(exports) {
    "use strict";
    var Scalar = require_Scalar();
    var nullTag = {
      identify: /* @__PURE__ */ __name((value) => value == null, "identify"),
      createNode: /* @__PURE__ */ __name(() => new Scalar.Scalar(null), "createNode"),
      default: true,
      tag: "tag:yaml.org,2002:null",
      test: /^(?:~|[Nn]ull|NULL)?$/,
      resolve: /* @__PURE__ */ __name(() => new Scalar.Scalar(null), "resolve"),
      stringify: /* @__PURE__ */ __name(({ source }, ctx) => typeof source === "string" && nullTag.test.test(source) ? source : ctx.options.nullStr, "stringify")
    };
    exports.nullTag = nullTag;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/core/bool.js
var require_bool = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/core/bool.js"(exports) {
    "use strict";
    var Scalar = require_Scalar();
    var boolTag = {
      identify: /* @__PURE__ */ __name((value) => typeof value === "boolean", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:bool",
      test: /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/,
      resolve: /* @__PURE__ */ __name((str) => new Scalar.Scalar(str[0] === "t" || str[0] === "T"), "resolve"),
      stringify({ source, value }, ctx) {
        if (source && boolTag.test.test(source)) {
          const sv = source[0] === "t" || source[0] === "T";
          if (value === sv)
            return source;
        }
        return value ? ctx.options.trueStr : ctx.options.falseStr;
      }
    };
    exports.boolTag = boolTag;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyNumber.js
var require_stringifyNumber = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyNumber.js"(exports) {
    "use strict";
    function stringifyNumber({ format, minFractionDigits, tag, value }) {
      if (typeof value === "bigint")
        return String(value);
      const num = typeof value === "number" ? value : Number(value);
      if (!isFinite(num))
        return isNaN(num) ? ".nan" : num < 0 ? "-.inf" : ".inf";
      let n = Object.is(value, -0) ? "-0" : JSON.stringify(value);
      if (!format && minFractionDigits && (!tag || tag === "tag:yaml.org,2002:float") && /^-?\d/.test(n) && !n.includes("e")) {
        let i = n.indexOf(".");
        if (i < 0) {
          i = n.length;
          n += ".";
        }
        let d = minFractionDigits - (n.length - i - 1);
        while (d-- > 0)
          n += "0";
      }
      return n;
    }
    __name(stringifyNumber, "stringifyNumber");
    exports.stringifyNumber = stringifyNumber;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/core/float.js
var require_float = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/core/float.js"(exports) {
    "use strict";
    var Scalar = require_Scalar();
    var stringifyNumber = require_stringifyNumber();
    var floatNaN = {
      identify: /* @__PURE__ */ __name((value) => typeof value === "number", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
      resolve: /* @__PURE__ */ __name((str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY, "resolve"),
      stringify: stringifyNumber.stringifyNumber
    };
    var floatExp = {
      identify: /* @__PURE__ */ __name((value) => typeof value === "number", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:float",
      format: "EXP",
      test: /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+$/,
      resolve: /* @__PURE__ */ __name((str) => parseFloat(str), "resolve"),
      stringify(node) {
        const num = Number(node.value);
        return isFinite(num) ? num.toExponential() : stringifyNumber.stringifyNumber(node);
      }
    };
    var float = {
      identify: /* @__PURE__ */ __name((value) => typeof value === "number", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*)$/,
      resolve(str) {
        const node = new Scalar.Scalar(parseFloat(str));
        const dot = str.indexOf(".");
        if (dot !== -1 && str[str.length - 1] === "0")
          node.minFractionDigits = str.length - dot - 1;
        return node;
      },
      stringify: stringifyNumber.stringifyNumber
    };
    exports.float = float;
    exports.floatExp = floatExp;
    exports.floatNaN = floatNaN;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/core/int.js
var require_int = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/core/int.js"(exports) {
    "use strict";
    var stringifyNumber = require_stringifyNumber();
    var intIdentify = /* @__PURE__ */ __name((value) => typeof value === "bigint" || Number.isInteger(value), "intIdentify");
    var intResolve = /* @__PURE__ */ __name((str, offset, radix, { intAsBigInt }) => intAsBigInt ? BigInt(str) : parseInt(str.substring(offset), radix), "intResolve");
    function intStringify(node, radix, prefix) {
      const { value } = node;
      if (intIdentify(value) && value >= 0)
        return prefix + value.toString(radix);
      return stringifyNumber.stringifyNumber(node);
    }
    __name(intStringify, "intStringify");
    var intOct = {
      identify: /* @__PURE__ */ __name((value) => intIdentify(value) && value >= 0, "identify"),
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "OCT",
      test: /^0o[0-7]+$/,
      resolve: /* @__PURE__ */ __name((str, _onError, opt) => intResolve(str, 2, 8, opt), "resolve"),
      stringify: /* @__PURE__ */ __name((node) => intStringify(node, 8, "0o"), "stringify")
    };
    var int = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      test: /^[-+]?[0-9]+$/,
      resolve: /* @__PURE__ */ __name((str, _onError, opt) => intResolve(str, 0, 10, opt), "resolve"),
      stringify: stringifyNumber.stringifyNumber
    };
    var intHex = {
      identify: /* @__PURE__ */ __name((value) => intIdentify(value) && value >= 0, "identify"),
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "HEX",
      test: /^0x[0-9a-fA-F]+$/,
      resolve: /* @__PURE__ */ __name((str, _onError, opt) => intResolve(str, 2, 16, opt), "resolve"),
      stringify: /* @__PURE__ */ __name((node) => intStringify(node, 16, "0x"), "stringify")
    };
    exports.int = int;
    exports.intHex = intHex;
    exports.intOct = intOct;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/core/schema.js
var require_schema = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/core/schema.js"(exports) {
    "use strict";
    var map2 = require_map();
    var _null = require_null();
    var seq = require_seq();
    var string = require_string();
    var bool = require_bool();
    var float = require_float();
    var int = require_int();
    var schema = [
      map2.map,
      seq.seq,
      string.string,
      _null.nullTag,
      bool.boolTag,
      int.intOct,
      int.int,
      int.intHex,
      float.floatNaN,
      float.floatExp,
      float.float
    ];
    exports.schema = schema;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/json/schema.js
var require_schema2 = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/json/schema.js"(exports) {
    "use strict";
    var Scalar = require_Scalar();
    var map2 = require_map();
    var seq = require_seq();
    function intIdentify(value) {
      return typeof value === "bigint" || Number.isInteger(value);
    }
    __name(intIdentify, "intIdentify");
    var stringifyJSON = /* @__PURE__ */ __name(({ value }) => JSON.stringify(value), "stringifyJSON");
    var jsonScalars = [
      {
        identify: /* @__PURE__ */ __name((value) => typeof value === "string", "identify"),
        default: true,
        tag: "tag:yaml.org,2002:str",
        resolve: /* @__PURE__ */ __name((str) => str, "resolve"),
        stringify: stringifyJSON
      },
      {
        identify: /* @__PURE__ */ __name((value) => value == null, "identify"),
        createNode: /* @__PURE__ */ __name(() => new Scalar.Scalar(null), "createNode"),
        default: true,
        tag: "tag:yaml.org,2002:null",
        test: /^null$/,
        resolve: /* @__PURE__ */ __name(() => null, "resolve"),
        stringify: stringifyJSON
      },
      {
        identify: /* @__PURE__ */ __name((value) => typeof value === "boolean", "identify"),
        default: true,
        tag: "tag:yaml.org,2002:bool",
        test: /^true$|^false$/,
        resolve: /* @__PURE__ */ __name((str) => str === "true", "resolve"),
        stringify: stringifyJSON
      },
      {
        identify: intIdentify,
        default: true,
        tag: "tag:yaml.org,2002:int",
        test: /^-?(?:0|[1-9][0-9]*)$/,
        resolve: /* @__PURE__ */ __name((str, _onError, { intAsBigInt }) => intAsBigInt ? BigInt(str) : parseInt(str, 10), "resolve"),
        stringify: /* @__PURE__ */ __name(({ value }) => intIdentify(value) ? value.toString() : JSON.stringify(value), "stringify")
      },
      {
        identify: /* @__PURE__ */ __name((value) => typeof value === "number", "identify"),
        default: true,
        tag: "tag:yaml.org,2002:float",
        test: /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$/,
        resolve: /* @__PURE__ */ __name((str) => parseFloat(str), "resolve"),
        stringify: stringifyJSON
      }
    ];
    var jsonError = {
      default: true,
      tag: "",
      test: /^/,
      resolve(str, onError) {
        onError(`Unresolved plain scalar ${JSON.stringify(str)}`);
        return str;
      }
    };
    var schema = [map2.map, seq.seq].concat(jsonScalars, jsonError);
    exports.schema = schema;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/binary.js
var require_binary = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/binary.js"(exports) {
    "use strict";
    var node_buffer = __require("buffer");
    var Scalar = require_Scalar();
    var stringifyString = require_stringifyString();
    var binary = {
      identify: /* @__PURE__ */ __name((value) => value instanceof Uint8Array, "identify"),
      // Buffer inherits from Uint8Array
      default: false,
      tag: "tag:yaml.org,2002:binary",
      /**
       * Returns a Buffer in node and an Uint8Array in browsers
       *
       * To use the resulting buffer as an image, you'll want to do something like:
       *
       *   const blob = new Blob([buffer], { type: 'image/jpeg' })
       *   document.querySelector('#photo').src = URL.createObjectURL(blob)
       */
      resolve(src, onError) {
        if (typeof node_buffer.Buffer === "function") {
          return node_buffer.Buffer.from(src, "base64");
        } else if (typeof atob === "function") {
          const str = atob(src.replace(/[\n\r]/g, ""));
          const buffer = new Uint8Array(str.length);
          for (let i = 0; i < str.length; ++i)
            buffer[i] = str.charCodeAt(i);
          return buffer;
        } else {
          onError("This environment does not support reading binary tags; either Buffer or atob is required");
          return src;
        }
      },
      stringify({ comment, type, value }, ctx, onComment, onChompKeep) {
        if (!value)
          return "";
        const buf = value;
        let str;
        if (typeof node_buffer.Buffer === "function") {
          str = buf instanceof node_buffer.Buffer ? buf.toString("base64") : node_buffer.Buffer.from(buf.buffer).toString("base64");
        } else if (typeof btoa === "function") {
          let s = "";
          for (let i = 0; i < buf.length; ++i)
            s += String.fromCharCode(buf[i]);
          str = btoa(s);
        } else {
          throw new Error("This environment does not support writing binary tags; either Buffer or btoa is required");
        }
        type ?? (type = Scalar.Scalar.BLOCK_LITERAL);
        if (type !== Scalar.Scalar.QUOTE_DOUBLE) {
          const lineWidth = Math.max(ctx.options.lineWidth - ctx.indent.length, ctx.options.minContentWidth);
          const n = Math.ceil(str.length / lineWidth);
          const lines = new Array(n);
          for (let i = 0, o = 0; i < n; ++i, o += lineWidth) {
            lines[i] = str.substr(o, lineWidth);
          }
          str = lines.join(type === Scalar.Scalar.BLOCK_LITERAL ? "\n" : " ");
        }
        return stringifyString.stringifyString({ comment, type, value: str }, ctx, onComment, onChompKeep);
      }
    };
    exports.binary = binary;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/pairs.js
var require_pairs = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/pairs.js"(exports) {
    "use strict";
    var identity = require_identity();
    var Pair = require_Pair();
    var Scalar = require_Scalar();
    var YAMLSeq2 = require_YAMLSeq();
    function resolvePairs(seq, onError) {
      if (identity.isSeq(seq)) {
        for (let i = 0; i < seq.items.length; ++i) {
          let item = seq.items[i];
          if (identity.isPair(item))
            continue;
          else if (identity.isMap(item)) {
            if (item.items.length > 1)
              onError("Each pair must have its own sequence indicator");
            const pair = item.items[0] || new Pair.Pair(new Scalar.Scalar(null));
            if (item.commentBefore)
              pair.key.commentBefore = pair.key.commentBefore ? `${item.commentBefore}
${pair.key.commentBefore}` : item.commentBefore;
            if (item.comment) {
              const cn = pair.value ?? pair.key;
              cn.comment = cn.comment ? `${item.comment}
${cn.comment}` : item.comment;
            }
            item = pair;
          }
          seq.items[i] = identity.isPair(item) ? item : new Pair.Pair(item);
        }
      } else
        onError("Expected a sequence for this tag");
      return seq;
    }
    __name(resolvePairs, "resolvePairs");
    function createPairs(schema, iterable, ctx) {
      const { replacer } = ctx;
      const pairs2 = new YAMLSeq2.YAMLSeq(schema);
      pairs2.tag = "tag:yaml.org,2002:pairs";
      let i = 0;
      if (iterable && Symbol.iterator in Object(iterable))
        for (let it of iterable) {
          if (typeof replacer === "function")
            it = replacer.call(iterable, String(i++), it);
          let key, value;
          if (Array.isArray(it)) {
            if (it.length === 2) {
              key = it[0];
              value = it[1];
            } else
              throw new TypeError(`Expected [key, value] tuple: ${it}`);
          } else if (it && it instanceof Object) {
            const keys = Object.keys(it);
            if (keys.length === 1) {
              key = keys[0];
              value = it[key];
            } else {
              throw new TypeError(`Expected tuple with one key, not ${keys.length} keys`);
            }
          } else {
            key = it;
          }
          pairs2.items.push(Pair.createPair(key, value, ctx));
        }
      return pairs2;
    }
    __name(createPairs, "createPairs");
    var pairs = {
      collection: "seq",
      default: false,
      tag: "tag:yaml.org,2002:pairs",
      resolve: resolvePairs,
      createNode: createPairs
    };
    exports.createPairs = createPairs;
    exports.pairs = pairs;
    exports.resolvePairs = resolvePairs;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/omap.js
var require_omap = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/omap.js"(exports) {
    "use strict";
    var identity = require_identity();
    var toJS = require_toJS();
    var YAMLMap2 = require_YAMLMap();
    var YAMLSeq2 = require_YAMLSeq();
    var pairs = require_pairs();
    var YAMLOMap = class _YAMLOMap extends YAMLSeq2.YAMLSeq {
      static {
        __name(this, "YAMLOMap");
      }
      constructor() {
        super();
        this.add = YAMLMap2.YAMLMap.prototype.add.bind(this);
        this.delete = YAMLMap2.YAMLMap.prototype.delete.bind(this);
        this.get = YAMLMap2.YAMLMap.prototype.get.bind(this);
        this.has = YAMLMap2.YAMLMap.prototype.has.bind(this);
        this.set = YAMLMap2.YAMLMap.prototype.set.bind(this);
        this.tag = _YAMLOMap.tag;
      }
      /**
       * If `ctx` is given, the return type is actually `Map<unknown, unknown>`,
       * but TypeScript won't allow widening the signature of a child method.
       */
      toJSON(_, ctx) {
        if (!ctx)
          return super.toJSON(_);
        const map2 = /* @__PURE__ */ new Map();
        if (ctx?.onCreate)
          ctx.onCreate(map2);
        for (const pair of this.items) {
          let key, value;
          if (identity.isPair(pair)) {
            key = toJS.toJS(pair.key, "", ctx);
            value = toJS.toJS(pair.value, key, ctx);
          } else {
            key = toJS.toJS(pair, "", ctx);
          }
          if (map2.has(key))
            throw new Error("Ordered maps must not include duplicate keys");
          map2.set(key, value);
        }
        return map2;
      }
      static from(schema, iterable, ctx) {
        const pairs$1 = pairs.createPairs(schema, iterable, ctx);
        const omap2 = new this();
        omap2.items = pairs$1.items;
        return omap2;
      }
    };
    YAMLOMap.tag = "tag:yaml.org,2002:omap";
    var omap = {
      collection: "seq",
      identify: /* @__PURE__ */ __name((value) => value instanceof Map, "identify"),
      nodeClass: YAMLOMap,
      default: false,
      tag: "tag:yaml.org,2002:omap",
      resolve(seq, onError) {
        const pairs$1 = pairs.resolvePairs(seq, onError);
        const seenKeys = [];
        for (const { key } of pairs$1.items) {
          if (identity.isScalar(key)) {
            if (seenKeys.includes(key.value)) {
              onError(`Ordered maps must not include duplicate keys: ${key.value}`);
            } else {
              seenKeys.push(key.value);
            }
          }
        }
        return Object.assign(new YAMLOMap(), pairs$1);
      },
      createNode: /* @__PURE__ */ __name((schema, iterable, ctx) => YAMLOMap.from(schema, iterable, ctx), "createNode")
    };
    exports.YAMLOMap = YAMLOMap;
    exports.omap = omap;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/bool.js
var require_bool2 = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/bool.js"(exports) {
    "use strict";
    var Scalar = require_Scalar();
    function boolStringify({ value, source }, ctx) {
      const boolObj = value ? trueTag : falseTag;
      if (source && boolObj.test.test(source))
        return source;
      return value ? ctx.options.trueStr : ctx.options.falseStr;
    }
    __name(boolStringify, "boolStringify");
    var trueTag = {
      identify: /* @__PURE__ */ __name((value) => value === true, "identify"),
      default: true,
      tag: "tag:yaml.org,2002:bool",
      test: /^(?:Y|y|[Yy]es|YES|[Tt]rue|TRUE|[Oo]n|ON)$/,
      resolve: /* @__PURE__ */ __name(() => new Scalar.Scalar(true), "resolve"),
      stringify: boolStringify
    };
    var falseTag = {
      identify: /* @__PURE__ */ __name((value) => value === false, "identify"),
      default: true,
      tag: "tag:yaml.org,2002:bool",
      test: /^(?:N|n|[Nn]o|NO|[Ff]alse|FALSE|[Oo]ff|OFF)$/,
      resolve: /* @__PURE__ */ __name(() => new Scalar.Scalar(false), "resolve"),
      stringify: boolStringify
    };
    exports.falseTag = falseTag;
    exports.trueTag = trueTag;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/float.js
var require_float2 = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/float.js"(exports) {
    "use strict";
    var Scalar = require_Scalar();
    var stringifyNumber = require_stringifyNumber();
    var floatNaN = {
      identify: /* @__PURE__ */ __name((value) => typeof value === "number", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
      resolve: /* @__PURE__ */ __name((str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY, "resolve"),
      stringify: stringifyNumber.stringifyNumber
    };
    var floatExp = {
      identify: /* @__PURE__ */ __name((value) => typeof value === "number", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:float",
      format: "EXP",
      test: /^[-+]?(?:[0-9][0-9_]*)?(?:\.[0-9_]*)?[eE][-+]?[0-9]+$/,
      resolve: /* @__PURE__ */ __name((str) => parseFloat(str.replace(/_/g, "")), "resolve"),
      stringify(node) {
        const num = Number(node.value);
        return isFinite(num) ? num.toExponential() : stringifyNumber.stringifyNumber(node);
      }
    };
    var float = {
      identify: /* @__PURE__ */ __name((value) => typeof value === "number", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^[-+]?(?:[0-9][0-9_]*)?\.[0-9_]*$/,
      resolve(str) {
        const node = new Scalar.Scalar(parseFloat(str.replace(/_/g, "")));
        const dot = str.indexOf(".");
        if (dot !== -1) {
          const f = str.substring(dot + 1).replace(/_/g, "");
          if (f[f.length - 1] === "0")
            node.minFractionDigits = f.length;
        }
        return node;
      },
      stringify: stringifyNumber.stringifyNumber
    };
    exports.float = float;
    exports.floatExp = floatExp;
    exports.floatNaN = floatNaN;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/int.js
var require_int2 = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/int.js"(exports) {
    "use strict";
    var stringifyNumber = require_stringifyNumber();
    var intIdentify = /* @__PURE__ */ __name((value) => typeof value === "bigint" || Number.isInteger(value), "intIdentify");
    function intResolve(str, offset, radix, { intAsBigInt }) {
      const sign = str[0];
      if (sign === "-" || sign === "+")
        offset += 1;
      str = str.substring(offset).replace(/_/g, "");
      if (intAsBigInt) {
        switch (radix) {
          case 2:
            str = `0b${str}`;
            break;
          case 8:
            str = `0o${str}`;
            break;
          case 16:
            str = `0x${str}`;
            break;
        }
        const n2 = BigInt(str);
        return sign === "-" ? BigInt(-1) * n2 : n2;
      }
      const n = parseInt(str, radix);
      return sign === "-" ? -1 * n : n;
    }
    __name(intResolve, "intResolve");
    function intStringify(node, radix, prefix) {
      const { value } = node;
      if (intIdentify(value)) {
        const str = value.toString(radix);
        return value < 0 ? "-" + prefix + str.substr(1) : prefix + str;
      }
      return stringifyNumber.stringifyNumber(node);
    }
    __name(intStringify, "intStringify");
    var intBin = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "BIN",
      test: /^[-+]?0b[0-1_]+$/,
      resolve: /* @__PURE__ */ __name((str, _onError, opt) => intResolve(str, 2, 2, opt), "resolve"),
      stringify: /* @__PURE__ */ __name((node) => intStringify(node, 2, "0b"), "stringify")
    };
    var intOct = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "OCT",
      test: /^[-+]?0[0-7_]+$/,
      resolve: /* @__PURE__ */ __name((str, _onError, opt) => intResolve(str, 1, 8, opt), "resolve"),
      stringify: /* @__PURE__ */ __name((node) => intStringify(node, 8, "0"), "stringify")
    };
    var int = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      test: /^[-+]?[0-9][0-9_]*$/,
      resolve: /* @__PURE__ */ __name((str, _onError, opt) => intResolve(str, 0, 10, opt), "resolve"),
      stringify: stringifyNumber.stringifyNumber
    };
    var intHex = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "HEX",
      test: /^[-+]?0x[0-9a-fA-F_]+$/,
      resolve: /* @__PURE__ */ __name((str, _onError, opt) => intResolve(str, 2, 16, opt), "resolve"),
      stringify: /* @__PURE__ */ __name((node) => intStringify(node, 16, "0x"), "stringify")
    };
    exports.int = int;
    exports.intBin = intBin;
    exports.intHex = intHex;
    exports.intOct = intOct;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/set.js
var require_set = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/set.js"(exports) {
    "use strict";
    var identity = require_identity();
    var Pair = require_Pair();
    var YAMLMap2 = require_YAMLMap();
    var YAMLSet = class _YAMLSet extends YAMLMap2.YAMLMap {
      static {
        __name(this, "YAMLSet");
      }
      constructor(schema) {
        super(schema);
        this.tag = _YAMLSet.tag;
      }
      add(key) {
        let pair;
        if (identity.isPair(key))
          pair = key;
        else if (key && typeof key === "object" && "key" in key && "value" in key && key.value === null)
          pair = new Pair.Pair(key.key, null);
        else
          pair = new Pair.Pair(key, null);
        const prev = YAMLMap2.findPair(this.items, pair.key);
        if (!prev)
          this.items.push(pair);
      }
      /**
       * If `keepPair` is `true`, returns the Pair matching `key`.
       * Otherwise, returns the value of that Pair's key.
       */
      get(key, keepPair) {
        const pair = YAMLMap2.findPair(this.items, key);
        return !keepPair && identity.isPair(pair) ? identity.isScalar(pair.key) ? pair.key.value : pair.key : pair;
      }
      set(key, value) {
        if (typeof value !== "boolean")
          throw new Error(`Expected boolean value for set(key, value) in a YAML set, not ${typeof value}`);
        const prev = YAMLMap2.findPair(this.items, key);
        if (prev && !value) {
          this.items.splice(this.items.indexOf(prev), 1);
        } else if (!prev && value) {
          this.items.push(new Pair.Pair(key));
        }
      }
      toJSON(_, ctx) {
        return super.toJSON(_, ctx, Set);
      }
      toString(ctx, onComment, onChompKeep) {
        if (!ctx)
          return JSON.stringify(this);
        if (this.hasAllNullValues(true))
          return super.toString(Object.assign({}, ctx, { allNullValues: true }), onComment, onChompKeep);
        else
          throw new Error("Set items must all have null values");
      }
      static from(schema, iterable, ctx) {
        const { replacer } = ctx;
        const set2 = new this(schema);
        if (iterable && Symbol.iterator in Object(iterable))
          for (let value of iterable) {
            if (typeof replacer === "function")
              value = replacer.call(iterable, value, value);
            set2.items.push(Pair.createPair(value, null, ctx));
          }
        return set2;
      }
    };
    YAMLSet.tag = "tag:yaml.org,2002:set";
    var set = {
      collection: "map",
      identify: /* @__PURE__ */ __name((value) => value instanceof Set, "identify"),
      nodeClass: YAMLSet,
      default: false,
      tag: "tag:yaml.org,2002:set",
      createNode: /* @__PURE__ */ __name((schema, iterable, ctx) => YAMLSet.from(schema, iterable, ctx), "createNode"),
      resolve(map2, onError) {
        if (identity.isMap(map2)) {
          if (map2.hasAllNullValues(true))
            return Object.assign(new YAMLSet(), map2);
          else
            onError("Set items must all have null values");
        } else
          onError("Expected a mapping for this tag");
        return map2;
      }
    };
    exports.YAMLSet = YAMLSet;
    exports.set = set;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/timestamp.js
var require_timestamp = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/timestamp.js"(exports) {
    "use strict";
    var stringifyNumber = require_stringifyNumber();
    function parseSexagesimal(str, asBigInt) {
      const sign = str[0];
      const parts = sign === "-" || sign === "+" ? str.substring(1) : str;
      const num = /* @__PURE__ */ __name((n) => asBigInt ? BigInt(n) : Number(n), "num");
      const res = parts.replace(/_/g, "").split(":").reduce((res2, p) => res2 * num(60) + num(p), num(0));
      return sign === "-" ? num(-1) * res : res;
    }
    __name(parseSexagesimal, "parseSexagesimal");
    function stringifySexagesimal(node) {
      let { value } = node;
      let num = /* @__PURE__ */ __name((n) => n, "num");
      if (typeof value === "bigint")
        num = /* @__PURE__ */ __name((n) => BigInt(n), "num");
      else if (isNaN(value) || !isFinite(value))
        return stringifyNumber.stringifyNumber(node);
      let sign = "";
      if (value < 0) {
        sign = "-";
        value *= num(-1);
      }
      const _60 = num(60);
      const parts = [value % _60];
      if (value < 60) {
        parts.unshift(0);
      } else {
        value = (value - parts[0]) / _60;
        parts.unshift(value % _60);
        if (value >= 60) {
          value = (value - parts[0]) / _60;
          parts.unshift(value);
        }
      }
      return sign + parts.map((n) => String(n).padStart(2, "0")).join(":").replace(/000000\d*$/, "");
    }
    __name(stringifySexagesimal, "stringifySexagesimal");
    var intTime = {
      identify: /* @__PURE__ */ __name((value) => typeof value === "bigint" || Number.isInteger(value), "identify"),
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "TIME",
      test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+$/,
      resolve: /* @__PURE__ */ __name((str, _onError, { intAsBigInt }) => parseSexagesimal(str, intAsBigInt), "resolve"),
      stringify: stringifySexagesimal
    };
    var floatTime = {
      identify: /* @__PURE__ */ __name((value) => typeof value === "number", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:float",
      format: "TIME",
      test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*$/,
      resolve: /* @__PURE__ */ __name((str) => parseSexagesimal(str, false), "resolve"),
      stringify: stringifySexagesimal
    };
    var timestamp = {
      identify: /* @__PURE__ */ __name((value) => value instanceof Date, "identify"),
      default: true,
      tag: "tag:yaml.org,2002:timestamp",
      // If the time zone is omitted, the timestamp is assumed to be specified in UTC. The time part
      // may be omitted altogether, resulting in a date format. In such a case, the time part is
      // assumed to be 00:00:00Z (start of day, UTC).
      test: RegExp("^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?:(?:t|T|[ \\t]+)([0-9]{1,2}):([0-9]{1,2}):([0-9]{1,2}(\\.[0-9]+)?)(?:[ \\t]*(Z|[-+][012]?[0-9](?::[0-9]{2})?))?)?$"),
      resolve(str) {
        const match = str.match(timestamp.test);
        if (!match)
          throw new Error("!!timestamp expects a date, starting with yyyy-mm-dd");
        const [, year, month, day, hour, minute, second] = match.map(Number);
        const millisec = match[7] ? Number((match[7] + "00").substr(1, 3)) : 0;
        let date = Date.UTC(year, month - 1, day, hour || 0, minute || 0, second || 0, millisec);
        const tz = match[8];
        if (tz && tz !== "Z") {
          let d = parseSexagesimal(tz, false);
          if (Math.abs(d) < 30)
            d *= 60;
          date -= 6e4 * d;
        }
        return new Date(date);
      },
      stringify: /* @__PURE__ */ __name(({ value }) => value?.toISOString().replace(/(T00:00:00)?\.000Z$/, "") ?? "", "stringify")
    };
    exports.floatTime = floatTime;
    exports.intTime = intTime;
    exports.timestamp = timestamp;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/schema.js
var require_schema3 = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/yaml-1.1/schema.js"(exports) {
    "use strict";
    var map2 = require_map();
    var _null = require_null();
    var seq = require_seq();
    var string = require_string();
    var binary = require_binary();
    var bool = require_bool2();
    var float = require_float2();
    var int = require_int2();
    var merge = require_merge();
    var omap = require_omap();
    var pairs = require_pairs();
    var set = require_set();
    var timestamp = require_timestamp();
    var schema = [
      map2.map,
      seq.seq,
      string.string,
      _null.nullTag,
      bool.trueTag,
      bool.falseTag,
      int.intBin,
      int.intOct,
      int.int,
      int.intHex,
      float.floatNaN,
      float.floatExp,
      float.float,
      binary.binary,
      merge.merge,
      omap.omap,
      pairs.pairs,
      set.set,
      timestamp.intTime,
      timestamp.floatTime,
      timestamp.timestamp
    ];
    exports.schema = schema;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/tags.js
var require_tags = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/tags.js"(exports) {
    "use strict";
    var map2 = require_map();
    var _null = require_null();
    var seq = require_seq();
    var string = require_string();
    var bool = require_bool();
    var float = require_float();
    var int = require_int();
    var schema = require_schema();
    var schema$1 = require_schema2();
    var binary = require_binary();
    var merge = require_merge();
    var omap = require_omap();
    var pairs = require_pairs();
    var schema$2 = require_schema3();
    var set = require_set();
    var timestamp = require_timestamp();
    var schemas = /* @__PURE__ */ new Map([
      ["core", schema.schema],
      ["failsafe", [map2.map, seq.seq, string.string]],
      ["json", schema$1.schema],
      ["yaml11", schema$2.schema],
      ["yaml-1.1", schema$2.schema]
    ]);
    var tagsByName = {
      binary: binary.binary,
      bool: bool.boolTag,
      float: float.float,
      floatExp: float.floatExp,
      floatNaN: float.floatNaN,
      floatTime: timestamp.floatTime,
      int: int.int,
      intHex: int.intHex,
      intOct: int.intOct,
      intTime: timestamp.intTime,
      map: map2.map,
      merge: merge.merge,
      null: _null.nullTag,
      omap: omap.omap,
      pairs: pairs.pairs,
      seq: seq.seq,
      set: set.set,
      timestamp: timestamp.timestamp
    };
    var coreKnownTags = {
      "tag:yaml.org,2002:binary": binary.binary,
      "tag:yaml.org,2002:merge": merge.merge,
      "tag:yaml.org,2002:omap": omap.omap,
      "tag:yaml.org,2002:pairs": pairs.pairs,
      "tag:yaml.org,2002:set": set.set,
      "tag:yaml.org,2002:timestamp": timestamp.timestamp
    };
    function getTags(customTags, schemaName, addMergeTag) {
      const schemaTags = schemas.get(schemaName);
      if (schemaTags && !customTags) {
        return addMergeTag && !schemaTags.includes(merge.merge) ? schemaTags.concat(merge.merge) : schemaTags.slice();
      }
      let tags = schemaTags;
      if (!tags) {
        if (Array.isArray(customTags))
          tags = [];
        else {
          const keys = Array.from(schemas.keys()).filter((key) => key !== "yaml11").map((key) => JSON.stringify(key)).join(", ");
          throw new Error(`Unknown schema "${schemaName}"; use one of ${keys} or define customTags array`);
        }
      }
      if (Array.isArray(customTags)) {
        for (const tag of customTags)
          tags = tags.concat(tag);
      } else if (typeof customTags === "function") {
        tags = customTags(tags.slice());
      }
      if (addMergeTag)
        tags = tags.concat(merge.merge);
      return tags.reduce((tags2, tag) => {
        const tagObj = typeof tag === "string" ? tagsByName[tag] : tag;
        if (!tagObj) {
          const tagName = JSON.stringify(tag);
          const keys = Object.keys(tagsByName).map((key) => JSON.stringify(key)).join(", ");
          throw new Error(`Unknown custom tag ${tagName}; use one of ${keys}`);
        }
        if (!tags2.includes(tagObj))
          tags2.push(tagObj);
        return tags2;
      }, []);
    }
    __name(getTags, "getTags");
    exports.coreKnownTags = coreKnownTags;
    exports.getTags = getTags;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/Schema.js
var require_Schema = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/Schema.js"(exports) {
    "use strict";
    var identity = require_identity();
    var map2 = require_map();
    var seq = require_seq();
    var string = require_string();
    var tags = require_tags();
    var sortMapEntriesByKey = /* @__PURE__ */ __name((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0, "sortMapEntriesByKey");
    var Schema = class _Schema {
      static {
        __name(this, "Schema");
      }
      constructor({ compat, customTags, merge, resolveKnownTags, schema, sortMapEntries, toStringDefaults }) {
        this.compat = Array.isArray(compat) ? tags.getTags(compat, "compat") : compat ? tags.getTags(null, compat) : null;
        this.name = typeof schema === "string" && schema || "core";
        this.knownTags = resolveKnownTags ? tags.coreKnownTags : {};
        this.tags = tags.getTags(customTags, this.name, merge);
        this.toStringOptions = toStringDefaults ?? null;
        Object.defineProperty(this, identity.MAP, { value: map2.map });
        Object.defineProperty(this, identity.SCALAR, { value: string.string });
        Object.defineProperty(this, identity.SEQ, { value: seq.seq });
        this.sortMapEntries = typeof sortMapEntries === "function" ? sortMapEntries : sortMapEntries === true ? sortMapEntriesByKey : null;
      }
      clone() {
        const copy = Object.create(_Schema.prototype, Object.getOwnPropertyDescriptors(this));
        copy.tags = this.tags.slice();
        return copy;
      }
    };
    exports.Schema = Schema;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyDocument.js
var require_stringifyDocument = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyDocument.js"(exports) {
    "use strict";
    var identity = require_identity();
    var stringify = require_stringify();
    var stringifyComment = require_stringifyComment();
    function stringifyDocument(doc, options) {
      const lines = [];
      let hasDirectives = options.directives === true;
      if (options.directives !== false && doc.directives) {
        const dir = doc.directives.toString(doc);
        if (dir) {
          lines.push(dir);
          hasDirectives = true;
        } else if (doc.directives.docStart)
          hasDirectives = true;
      }
      if (hasDirectives)
        lines.push("---");
      const ctx = stringify.createStringifyContext(doc, options);
      const { commentString } = ctx.options;
      if (doc.commentBefore) {
        if (lines.length !== 1)
          lines.unshift("");
        const cs = commentString(doc.commentBefore);
        lines.unshift(stringifyComment.indentComment(cs, ""));
      }
      let chompKeep = false;
      let contentComment = null;
      if (doc.contents) {
        if (identity.isNode(doc.contents)) {
          if (doc.contents.spaceBefore && hasDirectives)
            lines.push("");
          if (doc.contents.commentBefore) {
            const cs = commentString(doc.contents.commentBefore);
            lines.push(stringifyComment.indentComment(cs, ""));
          }
          ctx.forceBlockIndent = !!doc.comment;
          contentComment = doc.contents.comment;
        }
        const onChompKeep = contentComment ? void 0 : () => chompKeep = true;
        let body = stringify.stringify(doc.contents, ctx, () => contentComment = null, onChompKeep);
        if (contentComment)
          body += stringifyComment.lineComment(body, "", commentString(contentComment));
        if ((body[0] === "|" || body[0] === ">") && lines[lines.length - 1] === "---") {
          lines[lines.length - 1] = `--- ${body}`;
        } else
          lines.push(body);
      } else {
        lines.push(stringify.stringify(doc.contents, ctx));
      }
      if (doc.directives?.docEnd) {
        if (doc.comment) {
          const cs = commentString(doc.comment);
          if (cs.includes("\n")) {
            lines.push("...");
            lines.push(stringifyComment.indentComment(cs, ""));
          } else {
            lines.push(`... ${cs}`);
          }
        } else {
          lines.push("...");
        }
      } else {
        let dc = doc.comment;
        if (dc && chompKeep)
          dc = dc.replace(/^\n+/, "");
        if (dc) {
          if ((!chompKeep || contentComment) && lines[lines.length - 1] !== "")
            lines.push("");
          lines.push(stringifyComment.indentComment(commentString(dc), ""));
        }
      }
      return lines.join("\n") + "\n";
    }
    __name(stringifyDocument, "stringifyDocument");
    exports.stringifyDocument = stringifyDocument;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/doc/Document.js
var require_Document = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/doc/Document.js"(exports) {
    "use strict";
    var Alias = require_Alias();
    var Collection = require_Collection();
    var identity = require_identity();
    var Pair = require_Pair();
    var toJS = require_toJS();
    var Schema = require_Schema();
    var stringifyDocument = require_stringifyDocument();
    var anchors = require_anchors();
    var applyReviver = require_applyReviver();
    var createNode = require_createNode();
    var directives = require_directives();
    var Document2 = class _Document {
      static {
        __name(this, "Document");
      }
      constructor(value, replacer, options) {
        this.commentBefore = null;
        this.comment = null;
        this.errors = [];
        this.warnings = [];
        Object.defineProperty(this, identity.NODE_TYPE, { value: identity.DOC });
        let _replacer = null;
        if (typeof replacer === "function" || Array.isArray(replacer)) {
          _replacer = replacer;
        } else if (options === void 0 && replacer) {
          options = replacer;
          replacer = void 0;
        }
        const opt = Object.assign({
          intAsBigInt: false,
          keepSourceTokens: false,
          logLevel: "warn",
          prettyErrors: true,
          strict: true,
          stringKeys: false,
          uniqueKeys: true,
          version: "1.2"
        }, options);
        this.options = opt;
        let { version } = opt;
        if (options?._directives) {
          this.directives = options._directives.atDocument();
          if (this.directives.yaml.explicit)
            version = this.directives.yaml.version;
        } else
          this.directives = new directives.Directives({ version });
        this.setSchema(version, options);
        this.contents = value === void 0 ? null : this.createNode(value, _replacer, options);
      }
      /**
       * Create a deep copy of this Document and its contents.
       *
       * Custom Node values that inherit from `Object` still refer to their original instances.
       */
      clone() {
        const copy = Object.create(_Document.prototype, {
          [identity.NODE_TYPE]: { value: identity.DOC }
        });
        copy.commentBefore = this.commentBefore;
        copy.comment = this.comment;
        copy.errors = this.errors.slice();
        copy.warnings = this.warnings.slice();
        copy.options = Object.assign({}, this.options);
        if (this.directives)
          copy.directives = this.directives.clone();
        copy.schema = this.schema.clone();
        copy.contents = identity.isNode(this.contents) ? this.contents.clone(copy.schema) : this.contents;
        if (this.range)
          copy.range = this.range.slice();
        return copy;
      }
      /** Adds a value to the document. */
      add(value) {
        if (assertCollection(this.contents))
          this.contents.add(value);
      }
      /** Adds a value to the document. */
      addIn(path10, value) {
        if (assertCollection(this.contents))
          this.contents.addIn(path10, value);
      }
      /**
       * Create a new `Alias` node, ensuring that the target `node` has the required anchor.
       *
       * If `node` already has an anchor, `name` is ignored.
       * Otherwise, the `node.anchor` value will be set to `name`,
       * or if an anchor with that name is already present in the document,
       * `name` will be used as a prefix for a new unique anchor.
       * If `name` is undefined, the generated anchor will use 'a' as a prefix.
       */
      createAlias(node, name) {
        if (!node.anchor) {
          const prev = anchors.anchorNames(this);
          node.anchor = // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
          !name || prev.has(name) ? anchors.findNewAnchor(name || "a", prev) : name;
        }
        return new Alias.Alias(node.anchor);
      }
      createNode(value, replacer, options) {
        let _replacer = void 0;
        if (typeof replacer === "function") {
          value = replacer.call({ "": value }, "", value);
          _replacer = replacer;
        } else if (Array.isArray(replacer)) {
          const keyToStr = /* @__PURE__ */ __name((v) => typeof v === "number" || v instanceof String || v instanceof Number, "keyToStr");
          const asStr = replacer.filter(keyToStr).map(String);
          if (asStr.length > 0)
            replacer = replacer.concat(asStr);
          _replacer = replacer;
        } else if (options === void 0 && replacer) {
          options = replacer;
          replacer = void 0;
        }
        const { aliasDuplicateObjects, anchorPrefix, flow, keepUndefined, onTagObj, tag } = options ?? {};
        const { onAnchor, setAnchors, sourceObjects } = anchors.createNodeAnchors(
          this,
          // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
          anchorPrefix || "a"
        );
        const ctx = {
          aliasDuplicateObjects: aliasDuplicateObjects ?? true,
          keepUndefined: keepUndefined ?? false,
          onAnchor,
          onTagObj,
          replacer: _replacer,
          schema: this.schema,
          sourceObjects
        };
        const node = createNode.createNode(value, tag, ctx);
        if (flow && identity.isCollection(node))
          node.flow = true;
        setAnchors();
        return node;
      }
      /**
       * Convert a key and a value into a `Pair` using the current schema,
       * recursively wrapping all values as `Scalar` or `Collection` nodes.
       */
      createPair(key, value, options = {}) {
        const k = this.createNode(key, null, options);
        const v = this.createNode(value, null, options);
        return new Pair.Pair(k, v);
      }
      /**
       * Removes a value from the document.
       * @returns `true` if the item was found and removed.
       */
      delete(key) {
        return assertCollection(this.contents) ? this.contents.delete(key) : false;
      }
      /**
       * Removes a value from the document.
       * @returns `true` if the item was found and removed.
       */
      deleteIn(path10) {
        if (Collection.isEmptyPath(path10)) {
          if (this.contents == null)
            return false;
          this.contents = null;
          return true;
        }
        return assertCollection(this.contents) ? this.contents.deleteIn(path10) : false;
      }
      /**
       * Returns item at `key`, or `undefined` if not found. By default unwraps
       * scalar values from their surrounding node; to disable set `keepScalar` to
       * `true` (collections are always returned intact).
       */
      get(key, keepScalar) {
        return identity.isCollection(this.contents) ? this.contents.get(key, keepScalar) : void 0;
      }
      /**
       * Returns item at `path`, or `undefined` if not found. By default unwraps
       * scalar values from their surrounding node; to disable set `keepScalar` to
       * `true` (collections are always returned intact).
       */
      getIn(path10, keepScalar) {
        if (Collection.isEmptyPath(path10))
          return !keepScalar && identity.isScalar(this.contents) ? this.contents.value : this.contents;
        return identity.isCollection(this.contents) ? this.contents.getIn(path10, keepScalar) : void 0;
      }
      /**
       * Checks if the document includes a value with the key `key`.
       */
      has(key) {
        return identity.isCollection(this.contents) ? this.contents.has(key) : false;
      }
      /**
       * Checks if the document includes a value at `path`.
       */
      hasIn(path10) {
        if (Collection.isEmptyPath(path10))
          return this.contents !== void 0;
        return identity.isCollection(this.contents) ? this.contents.hasIn(path10) : false;
      }
      /**
       * Sets a value in this document. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       */
      set(key, value) {
        if (this.contents == null) {
          this.contents = Collection.collectionFromPath(this.schema, [key], value);
        } else if (assertCollection(this.contents)) {
          this.contents.set(key, value);
        }
      }
      /**
       * Sets a value in this document. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       */
      setIn(path10, value) {
        if (Collection.isEmptyPath(path10)) {
          this.contents = value;
        } else if (this.contents == null) {
          this.contents = Collection.collectionFromPath(this.schema, Array.from(path10), value);
        } else if (assertCollection(this.contents)) {
          this.contents.setIn(path10, value);
        }
      }
      /**
       * Change the YAML version and schema used by the document.
       * A `null` version disables support for directives, explicit tags, anchors, and aliases.
       * It also requires the `schema` option to be given as a `Schema` instance value.
       *
       * Overrides all previously set schema options.
       */
      setSchema(version, options = {}) {
        if (typeof version === "number")
          version = String(version);
        let opt;
        switch (version) {
          case "1.1":
            if (this.directives)
              this.directives.yaml.version = "1.1";
            else
              this.directives = new directives.Directives({ version: "1.1" });
            opt = { resolveKnownTags: false, schema: "yaml-1.1" };
            break;
          case "1.2":
          case "next":
            if (this.directives)
              this.directives.yaml.version = version;
            else
              this.directives = new directives.Directives({ version });
            opt = { resolveKnownTags: true, schema: "core" };
            break;
          case null:
            if (this.directives)
              delete this.directives;
            opt = null;
            break;
          default: {
            const sv = JSON.stringify(version);
            throw new Error(`Expected '1.1', '1.2' or null as first argument, but found: ${sv}`);
          }
        }
        if (options.schema instanceof Object)
          this.schema = options.schema;
        else if (opt)
          this.schema = new Schema.Schema(Object.assign(opt, options));
        else
          throw new Error(`With a null YAML version, the { schema: Schema } option is required`);
      }
      // json & jsonArg are only used from toJSON()
      toJS({ json, jsonArg, mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
        const ctx = {
          anchors: /* @__PURE__ */ new Map(),
          doc: this,
          keep: !json,
          mapAsMap: mapAsMap === true,
          mapKeyWarned: false,
          maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
        };
        const res = toJS.toJS(this.contents, jsonArg ?? "", ctx);
        if (typeof onAnchor === "function")
          for (const { count, res: res2 } of ctx.anchors.values())
            onAnchor(res2, count);
        return typeof reviver === "function" ? applyReviver.applyReviver(reviver, { "": res }, "", res) : res;
      }
      /**
       * A JSON representation of the document `contents`.
       *
       * @param jsonArg Used by `JSON.stringify` to indicate the array index or
       *   property name.
       */
      toJSON(jsonArg, onAnchor) {
        return this.toJS({ json: true, jsonArg, mapAsMap: false, onAnchor });
      }
      /** A YAML representation of the document. */
      toString(options = {}) {
        if (this.errors.length > 0)
          throw new Error("Document with errors cannot be stringified");
        if ("indent" in options && (!Number.isInteger(options.indent) || Number(options.indent) <= 0)) {
          const s = JSON.stringify(options.indent);
          throw new Error(`"indent" option must be a positive integer, not ${s}`);
        }
        return stringifyDocument.stringifyDocument(this, options);
      }
    };
    function assertCollection(contents) {
      if (identity.isCollection(contents))
        return true;
      throw new Error("Expected a YAML collection as document contents");
    }
    __name(assertCollection, "assertCollection");
    exports.Document = Document2;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/errors.js
var require_errors = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/errors.js"(exports) {
    "use strict";
    var YAMLError = class extends Error {
      static {
        __name(this, "YAMLError");
      }
      constructor(name, pos, code, message) {
        super();
        this.name = name;
        this.code = code;
        this.message = message;
        this.pos = pos;
      }
    };
    var YAMLParseError = class extends YAMLError {
      static {
        __name(this, "YAMLParseError");
      }
      constructor(pos, code, message) {
        super("YAMLParseError", pos, code, message);
      }
    };
    var YAMLWarning = class extends YAMLError {
      static {
        __name(this, "YAMLWarning");
      }
      constructor(pos, code, message) {
        super("YAMLWarning", pos, code, message);
      }
    };
    var prettifyError = /* @__PURE__ */ __name((src, lc) => (error) => {
      if (error.pos[0] === -1)
        return;
      error.linePos = error.pos.map((pos) => lc.linePos(pos));
      const { line, col } = error.linePos[0];
      error.message += ` at line ${line}, column ${col}`;
      let ci = col - 1;
      let lineStr = src.substring(lc.lineStarts[line - 1], lc.lineStarts[line]).replace(/[\n\r]+$/, "");
      if (ci >= 60 && lineStr.length > 80) {
        const trimStart = Math.min(ci - 39, lineStr.length - 79);
        lineStr = "\u2026" + lineStr.substring(trimStart);
        ci -= trimStart - 1;
      }
      if (lineStr.length > 80)
        lineStr = lineStr.substring(0, 79) + "\u2026";
      if (line > 1 && /^ *$/.test(lineStr.substring(0, ci))) {
        let prev = src.substring(lc.lineStarts[line - 2], lc.lineStarts[line - 1]);
        if (prev.length > 80)
          prev = prev.substring(0, 79) + "\u2026\n";
        lineStr = prev + lineStr;
      }
      if (/[^ ]/.test(lineStr)) {
        let count = 1;
        const end = error.linePos[1];
        if (end?.line === line && end.col > col) {
          count = Math.max(1, Math.min(end.col - col, 80 - ci));
        }
        const pointer = " ".repeat(ci) + "^".repeat(count);
        error.message += `:

${lineStr}
${pointer}
`;
      }
    }, "prettifyError");
    exports.YAMLError = YAMLError;
    exports.YAMLParseError = YAMLParseError;
    exports.YAMLWarning = YAMLWarning;
    exports.prettifyError = prettifyError;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-props.js
var require_resolve_props = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-props.js"(exports) {
    "use strict";
    function resolveProps(tokens, { flow, indicator, next, offset, onError, parentIndent, startOnNewline }) {
      let spaceBefore = false;
      let atNewline = startOnNewline;
      let hasSpace = startOnNewline;
      let comment = "";
      let commentSep = "";
      let hasNewline = false;
      let reqSpace = false;
      let tab = null;
      let anchor = null;
      let tag = null;
      let newlineAfterProp = null;
      let comma = null;
      let found = null;
      let start = null;
      for (const token of tokens) {
        if (reqSpace) {
          if (token.type !== "space" && token.type !== "newline" && token.type !== "comma")
            onError(token.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
          reqSpace = false;
        }
        if (tab) {
          if (atNewline && token.type !== "comment" && token.type !== "newline") {
            onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
          }
          tab = null;
        }
        switch (token.type) {
          case "space":
            if (!flow && (indicator !== "doc-start" || next?.type !== "flow-collection") && token.source.includes("	")) {
              tab = token;
            }
            hasSpace = true;
            break;
          case "comment": {
            if (!hasSpace)
              onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
            const cb = token.source.substring(1) || " ";
            if (!comment)
              comment = cb;
            else
              comment += commentSep + cb;
            commentSep = "";
            atNewline = false;
            break;
          }
          case "newline":
            if (atNewline) {
              if (comment)
                comment += token.source;
              else if (!found || indicator !== "seq-item-ind")
                spaceBefore = true;
            } else
              commentSep += token.source;
            atNewline = true;
            hasNewline = true;
            if (anchor || tag)
              newlineAfterProp = token;
            hasSpace = true;
            break;
          case "anchor":
            if (anchor)
              onError(token, "MULTIPLE_ANCHORS", "A node can have at most one anchor");
            if (token.source.endsWith(":"))
              onError(token.offset + token.source.length - 1, "BAD_ALIAS", "Anchor ending in : is ambiguous", true);
            anchor = token;
            start ?? (start = token.offset);
            atNewline = false;
            hasSpace = false;
            reqSpace = true;
            break;
          case "tag": {
            if (tag)
              onError(token, "MULTIPLE_TAGS", "A node can have at most one tag");
            tag = token;
            start ?? (start = token.offset);
            atNewline = false;
            hasSpace = false;
            reqSpace = true;
            break;
          }
          case indicator:
            if (anchor || tag)
              onError(token, "BAD_PROP_ORDER", `Anchors and tags must be after the ${token.source} indicator`);
            if (found)
              onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.source} in ${flow ?? "collection"}`);
            found = token;
            atNewline = indicator === "seq-item-ind" || indicator === "explicit-key-ind";
            hasSpace = false;
            break;
          case "comma":
            if (flow) {
              if (comma)
                onError(token, "UNEXPECTED_TOKEN", `Unexpected , in ${flow}`);
              comma = token;
              atNewline = false;
              hasSpace = false;
              break;
            }
          // else fallthrough
          default:
            onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.type} token`);
            atNewline = false;
            hasSpace = false;
        }
      }
      const last = tokens[tokens.length - 1];
      const end = last ? last.offset + last.source.length : offset;
      if (reqSpace && next && next.type !== "space" && next.type !== "newline" && next.type !== "comma" && (next.type !== "scalar" || next.source !== "")) {
        onError(next.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
      }
      if (tab && (atNewline && tab.indent <= parentIndent || next?.type === "block-map" || next?.type === "block-seq"))
        onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
      return {
        comma,
        found,
        spaceBefore,
        comment,
        hasNewline,
        anchor,
        tag,
        newlineAfterProp,
        end,
        start: start ?? end
      };
    }
    __name(resolveProps, "resolveProps");
    exports.resolveProps = resolveProps;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/util-contains-newline.js
var require_util_contains_newline = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/util-contains-newline.js"(exports) {
    "use strict";
    function containsNewline(key) {
      if (!key)
        return null;
      switch (key.type) {
        case "alias":
        case "scalar":
        case "double-quoted-scalar":
        case "single-quoted-scalar":
          if (key.source.includes("\n"))
            return true;
          if (key.end) {
            for (const st of key.end)
              if (st.type === "newline")
                return true;
          }
          return false;
        case "flow-collection":
          for (const it of key.items) {
            for (const st of it.start)
              if (st.type === "newline")
                return true;
            if (it.sep) {
              for (const st of it.sep)
                if (st.type === "newline")
                  return true;
            }
            if (containsNewline(it.key) || containsNewline(it.value))
              return true;
          }
          return false;
        default:
          return true;
      }
    }
    __name(containsNewline, "containsNewline");
    exports.containsNewline = containsNewline;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/util-flow-indent-check.js
var require_util_flow_indent_check = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/util-flow-indent-check.js"(exports) {
    "use strict";
    var utilContainsNewline = require_util_contains_newline();
    function flowIndentCheck(indent, fc, onError) {
      if (fc?.type === "flow-collection") {
        const end = fc.end[0];
        if (end.indent === indent && (end.source === "]" || end.source === "}") && utilContainsNewline.containsNewline(fc)) {
          const msg = "Flow end indicator should be more indented than parent";
          onError(end, "BAD_INDENT", msg, true);
        }
      }
    }
    __name(flowIndentCheck, "flowIndentCheck");
    exports.flowIndentCheck = flowIndentCheck;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/util-map-includes.js
var require_util_map_includes = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/util-map-includes.js"(exports) {
    "use strict";
    var identity = require_identity();
    function mapIncludes(ctx, items, search) {
      const { uniqueKeys } = ctx.options;
      if (uniqueKeys === false)
        return false;
      const isEqual = typeof uniqueKeys === "function" ? uniqueKeys : (a, b) => a === b || identity.isScalar(a) && identity.isScalar(b) && a.value === b.value;
      return items.some((pair) => isEqual(pair.key, search));
    }
    __name(mapIncludes, "mapIncludes");
    exports.mapIncludes = mapIncludes;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-block-map.js
var require_resolve_block_map = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-block-map.js"(exports) {
    "use strict";
    var Pair = require_Pair();
    var YAMLMap2 = require_YAMLMap();
    var resolveProps = require_resolve_props();
    var utilContainsNewline = require_util_contains_newline();
    var utilFlowIndentCheck = require_util_flow_indent_check();
    var utilMapIncludes = require_util_map_includes();
    var startColMsg = "All mapping items must start at the same column";
    function resolveBlockMap({ composeNode, composeEmptyNode }, ctx, bm, onError, tag) {
      const NodeClass = tag?.nodeClass ?? YAMLMap2.YAMLMap;
      const map2 = new NodeClass(ctx.schema);
      if (ctx.atRoot)
        ctx.atRoot = false;
      let offset = bm.offset;
      let commentEnd = null;
      for (const collItem of bm.items) {
        const { start, key, sep, value } = collItem;
        const keyProps = resolveProps.resolveProps(start, {
          indicator: "explicit-key-ind",
          next: key ?? sep?.[0],
          offset,
          onError,
          parentIndent: bm.indent,
          startOnNewline: true
        });
        const implicitKey = !keyProps.found;
        if (implicitKey) {
          if (key) {
            if (key.type === "block-seq")
              onError(offset, "BLOCK_AS_IMPLICIT_KEY", "A block sequence may not be used as an implicit map key");
            else if ("indent" in key && key.indent !== bm.indent)
              onError(offset, "BAD_INDENT", startColMsg);
          }
          if (!keyProps.anchor && !keyProps.tag && !sep) {
            commentEnd = keyProps.end;
            if (keyProps.comment) {
              if (map2.comment)
                map2.comment += "\n" + keyProps.comment;
              else
                map2.comment = keyProps.comment;
            }
            continue;
          }
          if (keyProps.newlineAfterProp || utilContainsNewline.containsNewline(key)) {
            onError(key ?? start[start.length - 1], "MULTILINE_IMPLICIT_KEY", "Implicit keys need to be on a single line");
          }
        } else if (keyProps.found?.indent !== bm.indent) {
          onError(offset, "BAD_INDENT", startColMsg);
        }
        ctx.atKey = true;
        const keyStart = keyProps.end;
        const keyNode = key ? composeNode(ctx, key, keyProps, onError) : composeEmptyNode(ctx, keyStart, start, null, keyProps, onError);
        if (ctx.schema.compat)
          utilFlowIndentCheck.flowIndentCheck(bm.indent, key, onError);
        ctx.atKey = false;
        if (utilMapIncludes.mapIncludes(ctx, map2.items, keyNode))
          onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
        const valueProps = resolveProps.resolveProps(sep ?? [], {
          indicator: "map-value-ind",
          next: value,
          offset: keyNode.range[2],
          onError,
          parentIndent: bm.indent,
          startOnNewline: !key || key.type === "block-scalar"
        });
        offset = valueProps.end;
        if (valueProps.found) {
          if (implicitKey) {
            if (value?.type === "block-map" && !valueProps.hasNewline)
              onError(offset, "BLOCK_AS_IMPLICIT_KEY", "Nested mappings are not allowed in compact mappings");
            if (ctx.options.strict && keyProps.start < valueProps.found.offset - 1024)
              onError(keyNode.range, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit block mapping key");
          }
          const valueNode = value ? composeNode(ctx, value, valueProps, onError) : composeEmptyNode(ctx, offset, sep, null, valueProps, onError);
          if (ctx.schema.compat)
            utilFlowIndentCheck.flowIndentCheck(bm.indent, value, onError);
          offset = valueNode.range[2];
          const pair = new Pair.Pair(keyNode, valueNode);
          if (ctx.options.keepSourceTokens)
            pair.srcToken = collItem;
          map2.items.push(pair);
        } else {
          if (implicitKey)
            onError(keyNode.range, "MISSING_CHAR", "Implicit map keys need to be followed by map values");
          if (valueProps.comment) {
            if (keyNode.comment)
              keyNode.comment += "\n" + valueProps.comment;
            else
              keyNode.comment = valueProps.comment;
          }
          const pair = new Pair.Pair(keyNode);
          if (ctx.options.keepSourceTokens)
            pair.srcToken = collItem;
          map2.items.push(pair);
        }
      }
      if (commentEnd && commentEnd < offset)
        onError(commentEnd, "IMPOSSIBLE", "Map comment with trailing content");
      map2.range = [bm.offset, offset, commentEnd ?? offset];
      return map2;
    }
    __name(resolveBlockMap, "resolveBlockMap");
    exports.resolveBlockMap = resolveBlockMap;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-block-seq.js
var require_resolve_block_seq = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-block-seq.js"(exports) {
    "use strict";
    var YAMLSeq2 = require_YAMLSeq();
    var resolveProps = require_resolve_props();
    var utilFlowIndentCheck = require_util_flow_indent_check();
    function resolveBlockSeq({ composeNode, composeEmptyNode }, ctx, bs, onError, tag) {
      const NodeClass = tag?.nodeClass ?? YAMLSeq2.YAMLSeq;
      const seq = new NodeClass(ctx.schema);
      if (ctx.atRoot)
        ctx.atRoot = false;
      if (ctx.atKey)
        ctx.atKey = false;
      let offset = bs.offset;
      let commentEnd = null;
      for (const { start, value } of bs.items) {
        const props = resolveProps.resolveProps(start, {
          indicator: "seq-item-ind",
          next: value,
          offset,
          onError,
          parentIndent: bs.indent,
          startOnNewline: true
        });
        if (!props.found) {
          if (props.anchor || props.tag || value) {
            if (value?.type === "block-seq")
              onError(props.end, "BAD_INDENT", "All sequence items must start at the same column");
            else
              onError(offset, "MISSING_CHAR", "Sequence item without - indicator");
          } else {
            commentEnd = props.end;
            if (props.comment)
              seq.comment = props.comment;
            continue;
          }
        }
        const node = value ? composeNode(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, start, null, props, onError);
        if (ctx.schema.compat)
          utilFlowIndentCheck.flowIndentCheck(bs.indent, value, onError);
        offset = node.range[2];
        seq.items.push(node);
      }
      seq.range = [bs.offset, offset, commentEnd ?? offset];
      return seq;
    }
    __name(resolveBlockSeq, "resolveBlockSeq");
    exports.resolveBlockSeq = resolveBlockSeq;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-end.js
var require_resolve_end = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-end.js"(exports) {
    "use strict";
    function resolveEnd(end, offset, reqSpace, onError) {
      let comment = "";
      if (end) {
        let hasSpace = false;
        let sep = "";
        for (const token of end) {
          const { source, type } = token;
          switch (type) {
            case "space":
              hasSpace = true;
              break;
            case "comment": {
              if (reqSpace && !hasSpace)
                onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
              const cb = source.substring(1) || " ";
              if (!comment)
                comment = cb;
              else
                comment += sep + cb;
              sep = "";
              break;
            }
            case "newline":
              if (comment)
                sep += source;
              hasSpace = true;
              break;
            default:
              onError(token, "UNEXPECTED_TOKEN", `Unexpected ${type} at node end`);
          }
          offset += source.length;
        }
      }
      return { comment, offset };
    }
    __name(resolveEnd, "resolveEnd");
    exports.resolveEnd = resolveEnd;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-flow-collection.js
var require_resolve_flow_collection = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-flow-collection.js"(exports) {
    "use strict";
    var identity = require_identity();
    var Pair = require_Pair();
    var YAMLMap2 = require_YAMLMap();
    var YAMLSeq2 = require_YAMLSeq();
    var resolveEnd = require_resolve_end();
    var resolveProps = require_resolve_props();
    var utilContainsNewline = require_util_contains_newline();
    var utilMapIncludes = require_util_map_includes();
    var blockMsg = "Block collections are not allowed within flow collections";
    var isBlock = /* @__PURE__ */ __name((token) => token && (token.type === "block-map" || token.type === "block-seq"), "isBlock");
    function resolveFlowCollection({ composeNode, composeEmptyNode }, ctx, fc, onError, tag) {
      const isMap6 = fc.start.source === "{";
      const fcName = isMap6 ? "flow map" : "flow sequence";
      const NodeClass = tag?.nodeClass ?? (isMap6 ? YAMLMap2.YAMLMap : YAMLSeq2.YAMLSeq);
      const coll = new NodeClass(ctx.schema);
      coll.flow = true;
      const atRoot = ctx.atRoot;
      if (atRoot)
        ctx.atRoot = false;
      if (ctx.atKey)
        ctx.atKey = false;
      let offset = fc.offset + fc.start.source.length;
      for (let i = 0; i < fc.items.length; ++i) {
        const collItem = fc.items[i];
        const { start, key, sep, value } = collItem;
        const props = resolveProps.resolveProps(start, {
          flow: fcName,
          indicator: "explicit-key-ind",
          next: key ?? sep?.[0],
          offset,
          onError,
          parentIndent: fc.indent,
          startOnNewline: false
        });
        if (!props.found) {
          if (!props.anchor && !props.tag && !sep && !value) {
            if (i === 0 && props.comma)
              onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
            else if (i < fc.items.length - 1)
              onError(props.start, "UNEXPECTED_TOKEN", `Unexpected empty item in ${fcName}`);
            if (props.comment) {
              if (coll.comment)
                coll.comment += "\n" + props.comment;
              else
                coll.comment = props.comment;
            }
            offset = props.end;
            continue;
          }
          if (!isMap6 && ctx.options.strict && utilContainsNewline.containsNewline(key))
            onError(
              key,
              // checked by containsNewline()
              "MULTILINE_IMPLICIT_KEY",
              "Implicit keys of flow sequence pairs need to be on a single line"
            );
        }
        if (i === 0) {
          if (props.comma)
            onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
        } else {
          if (!props.comma)
            onError(props.start, "MISSING_CHAR", `Missing , between ${fcName} items`);
          if (props.comment) {
            let prevItemComment = "";
            loop: for (const st of start) {
              switch (st.type) {
                case "comma":
                case "space":
                  break;
                case "comment":
                  prevItemComment = st.source.substring(1);
                  break loop;
                default:
                  break loop;
              }
            }
            if (prevItemComment) {
              let prev = coll.items[coll.items.length - 1];
              if (identity.isPair(prev))
                prev = prev.value ?? prev.key;
              if (prev.comment)
                prev.comment += "\n" + prevItemComment;
              else
                prev.comment = prevItemComment;
              props.comment = props.comment.substring(prevItemComment.length + 1);
            }
          }
        }
        if (!isMap6 && !sep && !props.found) {
          const valueNode = value ? composeNode(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, sep, null, props, onError);
          coll.items.push(valueNode);
          offset = valueNode.range[2];
          if (isBlock(value))
            onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
        } else {
          ctx.atKey = true;
          const keyStart = props.end;
          const keyNode = key ? composeNode(ctx, key, props, onError) : composeEmptyNode(ctx, keyStart, start, null, props, onError);
          if (isBlock(key))
            onError(keyNode.range, "BLOCK_IN_FLOW", blockMsg);
          ctx.atKey = false;
          const valueProps = resolveProps.resolveProps(sep ?? [], {
            flow: fcName,
            indicator: "map-value-ind",
            next: value,
            offset: keyNode.range[2],
            onError,
            parentIndent: fc.indent,
            startOnNewline: false
          });
          if (valueProps.found) {
            if (!isMap6 && !props.found && ctx.options.strict) {
              if (sep)
                for (const st of sep) {
                  if (st === valueProps.found)
                    break;
                  if (st.type === "newline") {
                    onError(st, "MULTILINE_IMPLICIT_KEY", "Implicit keys of flow sequence pairs need to be on a single line");
                    break;
                  }
                }
              if (props.start < valueProps.found.offset - 1024)
                onError(valueProps.found, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit flow sequence key");
            }
          } else if (value) {
            if ("source" in value && value.source?.[0] === ":")
              onError(value, "MISSING_CHAR", `Missing space after : in ${fcName}`);
            else
              onError(valueProps.start, "MISSING_CHAR", `Missing , or : between ${fcName} items`);
          }
          const valueNode = value ? composeNode(ctx, value, valueProps, onError) : valueProps.found ? composeEmptyNode(ctx, valueProps.end, sep, null, valueProps, onError) : null;
          if (valueNode) {
            if (isBlock(value))
              onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
          } else if (valueProps.comment) {
            if (keyNode.comment)
              keyNode.comment += "\n" + valueProps.comment;
            else
              keyNode.comment = valueProps.comment;
          }
          const pair = new Pair.Pair(keyNode, valueNode);
          if (ctx.options.keepSourceTokens)
            pair.srcToken = collItem;
          if (isMap6) {
            const map2 = coll;
            if (utilMapIncludes.mapIncludes(ctx, map2.items, keyNode))
              onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
            map2.items.push(pair);
          } else {
            const map2 = new YAMLMap2.YAMLMap(ctx.schema);
            map2.flow = true;
            map2.items.push(pair);
            const endRange = (valueNode ?? keyNode).range;
            map2.range = [keyNode.range[0], endRange[1], endRange[2]];
            coll.items.push(map2);
          }
          offset = valueNode ? valueNode.range[2] : valueProps.end;
        }
      }
      const expectedEnd = isMap6 ? "}" : "]";
      const [ce, ...ee] = fc.end;
      let cePos = offset;
      if (ce?.source === expectedEnd)
        cePos = ce.offset + ce.source.length;
      else {
        const name = fcName[0].toUpperCase() + fcName.substring(1);
        const msg = atRoot ? `${name} must end with a ${expectedEnd}` : `${name} in block collection must be sufficiently indented and end with a ${expectedEnd}`;
        onError(offset, atRoot ? "MISSING_CHAR" : "BAD_INDENT", msg);
        if (ce && ce.source.length !== 1)
          ee.unshift(ce);
      }
      if (ee.length > 0) {
        const end = resolveEnd.resolveEnd(ee, cePos, ctx.options.strict, onError);
        if (end.comment) {
          if (coll.comment)
            coll.comment += "\n" + end.comment;
          else
            coll.comment = end.comment;
        }
        coll.range = [fc.offset, cePos, end.offset];
      } else {
        coll.range = [fc.offset, cePos, cePos];
      }
      return coll;
    }
    __name(resolveFlowCollection, "resolveFlowCollection");
    exports.resolveFlowCollection = resolveFlowCollection;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/compose-collection.js
var require_compose_collection = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/compose-collection.js"(exports) {
    "use strict";
    var identity = require_identity();
    var Scalar = require_Scalar();
    var YAMLMap2 = require_YAMLMap();
    var YAMLSeq2 = require_YAMLSeq();
    var resolveBlockMap = require_resolve_block_map();
    var resolveBlockSeq = require_resolve_block_seq();
    var resolveFlowCollection = require_resolve_flow_collection();
    function resolveCollection(CN, ctx, token, onError, tagName, tag) {
      const coll = token.type === "block-map" ? resolveBlockMap.resolveBlockMap(CN, ctx, token, onError, tag) : token.type === "block-seq" ? resolveBlockSeq.resolveBlockSeq(CN, ctx, token, onError, tag) : resolveFlowCollection.resolveFlowCollection(CN, ctx, token, onError, tag);
      const Coll = coll.constructor;
      if (tagName === "!" || tagName === Coll.tagName) {
        coll.tag = Coll.tagName;
        return coll;
      }
      if (tagName)
        coll.tag = tagName;
      return coll;
    }
    __name(resolveCollection, "resolveCollection");
    function composeCollection(CN, ctx, token, props, onError) {
      const tagToken = props.tag;
      const tagName = !tagToken ? null : ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg));
      if (token.type === "block-seq") {
        const { anchor, newlineAfterProp: nl } = props;
        const lastProp = anchor && tagToken ? anchor.offset > tagToken.offset ? anchor : tagToken : anchor ?? tagToken;
        if (lastProp && (!nl || nl.offset < lastProp.offset)) {
          const message = "Missing newline after block sequence props";
          onError(lastProp, "MISSING_CHAR", message);
        }
      }
      const expType = token.type === "block-map" ? "map" : token.type === "block-seq" ? "seq" : token.start.source === "{" ? "map" : "seq";
      if (!tagToken || !tagName || tagName === "!" || tagName === YAMLMap2.YAMLMap.tagName && expType === "map" || tagName === YAMLSeq2.YAMLSeq.tagName && expType === "seq") {
        return resolveCollection(CN, ctx, token, onError, tagName);
      }
      let tag = ctx.schema.tags.find((t) => t.tag === tagName && t.collection === expType);
      if (!tag) {
        const kt = ctx.schema.knownTags[tagName];
        if (kt?.collection === expType) {
          ctx.schema.tags.push(Object.assign({}, kt, { default: false }));
          tag = kt;
        } else {
          if (kt) {
            onError(tagToken, "BAD_COLLECTION_TYPE", `${kt.tag} used for ${expType} collection, but expects ${kt.collection ?? "scalar"}`, true);
          } else {
            onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, true);
          }
          return resolveCollection(CN, ctx, token, onError, tagName);
        }
      }
      const coll = resolveCollection(CN, ctx, token, onError, tagName, tag);
      const res = tag.resolve?.(coll, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg), ctx.options) ?? coll;
      const node = identity.isNode(res) ? res : new Scalar.Scalar(res);
      node.range = coll.range;
      node.tag = tagName;
      if (tag?.format)
        node.format = tag.format;
      return node;
    }
    __name(composeCollection, "composeCollection");
    exports.composeCollection = composeCollection;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-block-scalar.js
var require_resolve_block_scalar = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-block-scalar.js"(exports) {
    "use strict";
    var Scalar = require_Scalar();
    function resolveBlockScalar(ctx, scalar, onError) {
      const start = scalar.offset;
      const header = parseBlockScalarHeader(scalar, ctx.options.strict, onError);
      if (!header)
        return { value: "", type: null, comment: "", range: [start, start, start] };
      const type = header.mode === ">" ? Scalar.Scalar.BLOCK_FOLDED : Scalar.Scalar.BLOCK_LITERAL;
      const lines = scalar.source ? splitLines(scalar.source) : [];
      let chompStart = lines.length;
      for (let i = lines.length - 1; i >= 0; --i) {
        const content = lines[i][1];
        if (content === "" || content === "\r")
          chompStart = i;
        else
          break;
      }
      if (chompStart === 0) {
        const value2 = header.chomp === "+" && lines.length > 0 ? "\n".repeat(Math.max(1, lines.length - 1)) : "";
        let end2 = start + header.length;
        if (scalar.source)
          end2 += scalar.source.length;
        return { value: value2, type, comment: header.comment, range: [start, end2, end2] };
      }
      let trimIndent = scalar.indent + header.indent;
      let offset = scalar.offset + header.length;
      let contentStart = 0;
      for (let i = 0; i < chompStart; ++i) {
        const [indent, content] = lines[i];
        if (content === "" || content === "\r") {
          if (header.indent === 0 && indent.length > trimIndent)
            trimIndent = indent.length;
        } else {
          if (indent.length < trimIndent) {
            const message = "Block scalars with more-indented leading empty lines must use an explicit indentation indicator";
            onError(offset + indent.length, "MISSING_CHAR", message);
          }
          if (header.indent === 0)
            trimIndent = indent.length;
          contentStart = i;
          if (trimIndent === 0 && !ctx.atRoot) {
            const message = "Block scalar values in collections must be indented";
            onError(offset, "BAD_INDENT", message);
          }
          break;
        }
        offset += indent.length + content.length + 1;
      }
      for (let i = lines.length - 1; i >= chompStart; --i) {
        if (lines[i][0].length > trimIndent)
          chompStart = i + 1;
      }
      let value = "";
      let sep = "";
      let prevMoreIndented = false;
      for (let i = 0; i < contentStart; ++i)
        value += lines[i][0].slice(trimIndent) + "\n";
      for (let i = contentStart; i < chompStart; ++i) {
        let [indent, content] = lines[i];
        offset += indent.length + content.length + 1;
        const crlf = content[content.length - 1] === "\r";
        if (crlf)
          content = content.slice(0, -1);
        if (content && indent.length < trimIndent) {
          const src = header.indent ? "explicit indentation indicator" : "first line";
          const message = `Block scalar lines must not be less indented than their ${src}`;
          onError(offset - content.length - (crlf ? 2 : 1), "BAD_INDENT", message);
          indent = "";
        }
        if (type === Scalar.Scalar.BLOCK_LITERAL) {
          value += sep + indent.slice(trimIndent) + content;
          sep = "\n";
        } else if (indent.length > trimIndent || content[0] === "	") {
          if (sep === " ")
            sep = "\n";
          else if (!prevMoreIndented && sep === "\n")
            sep = "\n\n";
          value += sep + indent.slice(trimIndent) + content;
          sep = "\n";
          prevMoreIndented = true;
        } else if (content === "") {
          if (sep === "\n")
            value += "\n";
          else
            sep = "\n";
        } else {
          value += sep + content;
          sep = " ";
          prevMoreIndented = false;
        }
      }
      switch (header.chomp) {
        case "-":
          break;
        case "+":
          for (let i = chompStart; i < lines.length; ++i)
            value += "\n" + lines[i][0].slice(trimIndent);
          if (value[value.length - 1] !== "\n")
            value += "\n";
          break;
        default:
          value += "\n";
      }
      const end = start + header.length + scalar.source.length;
      return { value, type, comment: header.comment, range: [start, end, end] };
    }
    __name(resolveBlockScalar, "resolveBlockScalar");
    function parseBlockScalarHeader({ offset, props }, strict, onError) {
      if (props[0].type !== "block-scalar-header") {
        onError(props[0], "IMPOSSIBLE", "Block scalar header not found");
        return null;
      }
      const { source } = props[0];
      const mode = source[0];
      let indent = 0;
      let chomp = "";
      let error = -1;
      for (let i = 1; i < source.length; ++i) {
        const ch = source[i];
        if (!chomp && (ch === "-" || ch === "+"))
          chomp = ch;
        else {
          const n = Number(ch);
          if (!indent && n)
            indent = n;
          else if (error === -1)
            error = offset + i;
        }
      }
      if (error !== -1)
        onError(error, "UNEXPECTED_TOKEN", `Block scalar header includes extra characters: ${source}`);
      let hasSpace = false;
      let comment = "";
      let length = source.length;
      for (let i = 1; i < props.length; ++i) {
        const token = props[i];
        switch (token.type) {
          case "space":
            hasSpace = true;
          // fallthrough
          case "newline":
            length += token.source.length;
            break;
          case "comment":
            if (strict && !hasSpace) {
              const message = "Comments must be separated from other tokens by white space characters";
              onError(token, "MISSING_CHAR", message);
            }
            length += token.source.length;
            comment = token.source.substring(1);
            break;
          case "error":
            onError(token, "UNEXPECTED_TOKEN", token.message);
            length += token.source.length;
            break;
          /* istanbul ignore next should not happen */
          default: {
            const message = `Unexpected token in block scalar header: ${token.type}`;
            onError(token, "UNEXPECTED_TOKEN", message);
            const ts = token.source;
            if (ts && typeof ts === "string")
              length += ts.length;
          }
        }
      }
      return { mode, indent, chomp, comment, length };
    }
    __name(parseBlockScalarHeader, "parseBlockScalarHeader");
    function splitLines(source) {
      const split = source.split(/\n( *)/);
      const first = split[0];
      const m = first.match(/^( *)/);
      const line0 = m?.[1] ? [m[1], first.slice(m[1].length)] : ["", first];
      const lines = [line0];
      for (let i = 1; i < split.length; i += 2)
        lines.push([split[i], split[i + 1]]);
      return lines;
    }
    __name(splitLines, "splitLines");
    exports.resolveBlockScalar = resolveBlockScalar;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-flow-scalar.js
var require_resolve_flow_scalar = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-flow-scalar.js"(exports) {
    "use strict";
    var Scalar = require_Scalar();
    var resolveEnd = require_resolve_end();
    function resolveFlowScalar(scalar, strict, onError) {
      const { offset, type, source, end } = scalar;
      let _type;
      let value;
      const _onError = /* @__PURE__ */ __name((rel, code, msg) => onError(offset + rel, code, msg), "_onError");
      switch (type) {
        case "scalar":
          _type = Scalar.Scalar.PLAIN;
          value = plainValue(source, _onError);
          break;
        case "single-quoted-scalar":
          _type = Scalar.Scalar.QUOTE_SINGLE;
          value = singleQuotedValue(source, _onError);
          break;
        case "double-quoted-scalar":
          _type = Scalar.Scalar.QUOTE_DOUBLE;
          value = doubleQuotedValue(source, _onError);
          break;
        /* istanbul ignore next should not happen */
        default:
          onError(scalar, "UNEXPECTED_TOKEN", `Expected a flow scalar value, but found: ${type}`);
          return {
            value: "",
            type: null,
            comment: "",
            range: [offset, offset + source.length, offset + source.length]
          };
      }
      const valueEnd = offset + source.length;
      const re = resolveEnd.resolveEnd(end, valueEnd, strict, onError);
      return {
        value,
        type: _type,
        comment: re.comment,
        range: [offset, valueEnd, re.offset]
      };
    }
    __name(resolveFlowScalar, "resolveFlowScalar");
    function plainValue(source, onError) {
      let badChar = "";
      switch (source[0]) {
        /* istanbul ignore next should not happen */
        case "	":
          badChar = "a tab character";
          break;
        case ",":
          badChar = "flow indicator character ,";
          break;
        case "%":
          badChar = "directive indicator character %";
          break;
        case "|":
        case ">": {
          badChar = `block scalar indicator ${source[0]}`;
          break;
        }
        case "@":
        case "`": {
          badChar = `reserved character ${source[0]}`;
          break;
        }
      }
      if (badChar)
        onError(0, "BAD_SCALAR_START", `Plain value cannot start with ${badChar}`);
      return unfoldLines(source);
    }
    __name(plainValue, "plainValue");
    function singleQuotedValue(source, onError) {
      if (source[source.length - 1] !== "'" || source.length === 1)
        onError(source.length, "MISSING_CHAR", "Missing closing 'quote");
      return unfoldLines(source.slice(1, -1)).replace(/''/g, "'");
    }
    __name(singleQuotedValue, "singleQuotedValue");
    function unfoldLines(source) {
      const line = /(.*?)\r?\n/sy;
      let match = line.exec(source);
      if (!match)
        return source;
      let trimEnd, trimBoth;
      try {
        trimEnd = new RegExp("(?<![ 	])[ 	]+$");
        trimBoth = new RegExp("^[ 	]+|(?<![ 	])[ 	]+$", "g");
      } catch {
        trimEnd = /[ \t]+$/;
        trimBoth = /^[ \t]+|[ \t]+$/g;
      }
      let res = match[1].replace(trimEnd, "");
      let sep = " ";
      let pos = line.lastIndex;
      while (match = line.exec(source)) {
        const lm = match[1].replace(trimBoth, "");
        if (lm === "") {
          if (sep === "\n")
            res += sep;
          else
            sep = "\n";
        } else {
          res += sep + lm;
          sep = " ";
        }
        pos = line.lastIndex;
      }
      const last = /[ \t]*(.*)/sy;
      last.lastIndex = pos;
      match = last.exec(source);
      return res + sep + (match?.[1] ?? "");
    }
    __name(unfoldLines, "unfoldLines");
    function doubleQuotedValue(source, onError) {
      let res = "";
      for (let i = 1; i < source.length - 1; ++i) {
        const ch = source[i];
        if (ch === "\r" && source[i + 1] === "\n")
          continue;
        if (ch === "\n") {
          const { fold, offset } = foldNewline(source, i);
          res += fold;
          i = offset;
        } else if (ch === "\\") {
          let next = source[++i];
          const cc = escapeCodes[next];
          if (cc)
            res += cc;
          else if (next === "\n") {
            next = source[i + 1];
            while (next === " " || next === "	")
              next = source[++i + 1];
          } else if (next === "\r" && source[i + 1] === "\n") {
            next = source[++i + 1];
            while (next === " " || next === "	")
              next = source[++i + 1];
          } else if (next === "x" || next === "u" || next === "U") {
            const length = next === "x" ? 2 : next === "u" ? 4 : 8;
            res += parseCharCode(source, i + 1, length, onError);
            i += length;
          } else {
            const raw = source.substr(i - 1, 2);
            onError(i - 1, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
            res += raw;
          }
        } else if (ch === " " || ch === "	") {
          const wsStart = i;
          let next = source[i + 1];
          while (next === " " || next === "	")
            next = source[++i + 1];
          if (next !== "\n" && !(next === "\r" && source[i + 2] === "\n"))
            res += i > wsStart ? source.slice(wsStart, i + 1) : ch;
        } else {
          res += ch;
        }
      }
      if (source[source.length - 1] !== '"' || source.length === 1)
        onError(source.length, "MISSING_CHAR", 'Missing closing "quote');
      return res;
    }
    __name(doubleQuotedValue, "doubleQuotedValue");
    function foldNewline(source, offset) {
      let fold = "";
      let ch = source[offset + 1];
      while (ch === " " || ch === "	" || ch === "\n" || ch === "\r") {
        if (ch === "\r" && source[offset + 2] !== "\n")
          break;
        if (ch === "\n")
          fold += "\n";
        offset += 1;
        ch = source[offset + 1];
      }
      if (!fold)
        fold = " ";
      return { fold, offset };
    }
    __name(foldNewline, "foldNewline");
    var escapeCodes = {
      "0": "\0",
      // null character
      a: "\x07",
      // bell character
      b: "\b",
      // backspace
      e: "\x1B",
      // escape character
      f: "\f",
      // form feed
      n: "\n",
      // line feed
      r: "\r",
      // carriage return
      t: "	",
      // horizontal tab
      v: "\v",
      // vertical tab
      N: "\x85",
      // Unicode next line
      _: "\xA0",
      // Unicode non-breaking space
      L: "\u2028",
      // Unicode line separator
      P: "\u2029",
      // Unicode paragraph separator
      " ": " ",
      '"': '"',
      "/": "/",
      "\\": "\\",
      "	": "	"
    };
    function parseCharCode(source, offset, length, onError) {
      const cc = source.substr(offset, length);
      const ok = cc.length === length && /^[0-9a-fA-F]+$/.test(cc);
      const code = ok ? parseInt(cc, 16) : NaN;
      try {
        return String.fromCodePoint(code);
      } catch {
        const raw = source.substr(offset - 2, length + 2);
        onError(offset - 2, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
        return raw;
      }
    }
    __name(parseCharCode, "parseCharCode");
    exports.resolveFlowScalar = resolveFlowScalar;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/compose-scalar.js
var require_compose_scalar = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/compose-scalar.js"(exports) {
    "use strict";
    var identity = require_identity();
    var Scalar = require_Scalar();
    var resolveBlockScalar = require_resolve_block_scalar();
    var resolveFlowScalar = require_resolve_flow_scalar();
    function composeScalar(ctx, token, tagToken, onError) {
      const { value, type, comment, range } = token.type === "block-scalar" ? resolveBlockScalar.resolveBlockScalar(ctx, token, onError) : resolveFlowScalar.resolveFlowScalar(token, ctx.options.strict, onError);
      const tagName = tagToken ? ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg)) : null;
      let tag;
      if (ctx.options.stringKeys && ctx.atKey) {
        tag = ctx.schema[identity.SCALAR];
      } else if (tagName)
        tag = findScalarTagByName(ctx.schema, value, tagName, tagToken, onError);
      else if (token.type === "scalar")
        tag = findScalarTagByTest(ctx, value, token, onError);
      else
        tag = ctx.schema[identity.SCALAR];
      let scalar;
      try {
        const res = tag.resolve(value, (msg) => onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg), ctx.options);
        scalar = identity.isScalar(res) ? res : new Scalar.Scalar(res);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg);
        scalar = new Scalar.Scalar(value);
      }
      scalar.range = range;
      scalar.source = value;
      if (type)
        scalar.type = type;
      if (tagName)
        scalar.tag = tagName;
      if (tag.format)
        scalar.format = tag.format;
      if (comment)
        scalar.comment = comment;
      return scalar;
    }
    __name(composeScalar, "composeScalar");
    function findScalarTagByName(schema, value, tagName, tagToken, onError) {
      if (tagName === "!")
        return schema[identity.SCALAR];
      const matchWithTest = [];
      for (const tag of schema.tags) {
        if (!tag.collection && tag.tag === tagName) {
          if (tag.default && tag.test)
            matchWithTest.push(tag);
          else
            return tag;
        }
      }
      for (const tag of matchWithTest)
        if (tag.test?.test(value))
          return tag;
      const kt = schema.knownTags[tagName];
      if (kt && !kt.collection) {
        schema.tags.push(Object.assign({}, kt, { default: false, test: void 0 }));
        return kt;
      }
      onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, tagName !== "tag:yaml.org,2002:str");
      return schema[identity.SCALAR];
    }
    __name(findScalarTagByName, "findScalarTagByName");
    function findScalarTagByTest({ atKey, directives, schema }, value, token, onError) {
      const tag = schema.tags.find((tag2) => (tag2.default === true || atKey && tag2.default === "key") && tag2.test?.test(value)) || schema[identity.SCALAR];
      if (schema.compat) {
        const compat = schema.compat.find((tag2) => tag2.default && tag2.test?.test(value)) ?? schema[identity.SCALAR];
        if (tag.tag !== compat.tag) {
          const ts = directives.tagString(tag.tag);
          const cs = directives.tagString(compat.tag);
          const msg = `Value may be parsed as either ${ts} or ${cs}`;
          onError(token, "TAG_RESOLVE_FAILED", msg, true);
        }
      }
      return tag;
    }
    __name(findScalarTagByTest, "findScalarTagByTest");
    exports.composeScalar = composeScalar;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/util-empty-scalar-position.js
var require_util_empty_scalar_position = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/util-empty-scalar-position.js"(exports) {
    "use strict";
    function emptyScalarPosition(offset, before, pos) {
      if (before) {
        pos ?? (pos = before.length);
        for (let i = pos - 1; i >= 0; --i) {
          let st = before[i];
          switch (st.type) {
            case "space":
            case "comment":
            case "newline":
              offset -= st.source.length;
              continue;
          }
          st = before[++i];
          while (st?.type === "space") {
            offset += st.source.length;
            st = before[++i];
          }
          break;
        }
      }
      return offset;
    }
    __name(emptyScalarPosition, "emptyScalarPosition");
    exports.emptyScalarPosition = emptyScalarPosition;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/compose-node.js
var require_compose_node = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/compose-node.js"(exports) {
    "use strict";
    var Alias = require_Alias();
    var identity = require_identity();
    var composeCollection = require_compose_collection();
    var composeScalar = require_compose_scalar();
    var resolveEnd = require_resolve_end();
    var utilEmptyScalarPosition = require_util_empty_scalar_position();
    var CN = { composeNode, composeEmptyNode };
    function composeNode(ctx, token, props, onError) {
      const atKey = ctx.atKey;
      const { spaceBefore, comment, anchor, tag } = props;
      let node;
      let isSrcToken = true;
      switch (token.type) {
        case "alias":
          node = composeAlias(ctx, token, onError);
          if (anchor || tag)
            onError(token, "ALIAS_PROPS", "An alias node must not specify any properties");
          break;
        case "scalar":
        case "single-quoted-scalar":
        case "double-quoted-scalar":
        case "block-scalar":
          node = composeScalar.composeScalar(ctx, token, tag, onError);
          if (anchor)
            node.anchor = anchor.source.substring(1);
          break;
        case "block-map":
        case "block-seq":
        case "flow-collection":
          try {
            node = composeCollection.composeCollection(CN, ctx, token, props, onError);
            if (anchor)
              node.anchor = anchor.source.substring(1);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            onError(token, "RESOURCE_EXHAUSTION", message);
          }
          break;
        default: {
          const message = token.type === "error" ? token.message : `Unsupported token (type: ${token.type})`;
          onError(token, "UNEXPECTED_TOKEN", message);
          isSrcToken = false;
        }
      }
      node ?? (node = composeEmptyNode(ctx, token.offset, void 0, null, props, onError));
      if (anchor && node.anchor === "")
        onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
      if (atKey && ctx.options.stringKeys && (!identity.isScalar(node) || typeof node.value !== "string" || node.tag && node.tag !== "tag:yaml.org,2002:str")) {
        const msg = "With stringKeys, all keys must be strings";
        onError(tag ?? token, "NON_STRING_KEY", msg);
      }
      if (spaceBefore)
        node.spaceBefore = true;
      if (comment) {
        if (token.type === "scalar" && token.source === "")
          node.comment = comment;
        else
          node.commentBefore = comment;
      }
      if (ctx.options.keepSourceTokens && isSrcToken)
        node.srcToken = token;
      return node;
    }
    __name(composeNode, "composeNode");
    function composeEmptyNode(ctx, offset, before, pos, { spaceBefore, comment, anchor, tag, end }, onError) {
      const token = {
        type: "scalar",
        offset: utilEmptyScalarPosition.emptyScalarPosition(offset, before, pos),
        indent: -1,
        source: ""
      };
      const node = composeScalar.composeScalar(ctx, token, tag, onError);
      if (anchor) {
        node.anchor = anchor.source.substring(1);
        if (node.anchor === "")
          onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
      }
      if (spaceBefore)
        node.spaceBefore = true;
      if (comment) {
        node.comment = comment;
        node.range[2] = end;
      }
      return node;
    }
    __name(composeEmptyNode, "composeEmptyNode");
    function composeAlias({ options }, { offset, source, end }, onError) {
      const alias = new Alias.Alias(source.substring(1));
      if (alias.source === "")
        onError(offset, "BAD_ALIAS", "Alias cannot be an empty string");
      if (alias.source.endsWith(":"))
        onError(offset + source.length - 1, "BAD_ALIAS", "Alias ending in : is ambiguous", true);
      const valueEnd = offset + source.length;
      const re = resolveEnd.resolveEnd(end, valueEnd, options.strict, onError);
      alias.range = [offset, valueEnd, re.offset];
      if (re.comment)
        alias.comment = re.comment;
      return alias;
    }
    __name(composeAlias, "composeAlias");
    exports.composeEmptyNode = composeEmptyNode;
    exports.composeNode = composeNode;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/compose-doc.js
var require_compose_doc = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/compose-doc.js"(exports) {
    "use strict";
    var Document2 = require_Document();
    var composeNode = require_compose_node();
    var resolveEnd = require_resolve_end();
    var resolveProps = require_resolve_props();
    function composeDoc(options, directives, { offset, start, value, end }, onError) {
      const opts = Object.assign({ _directives: directives }, options);
      const doc = new Document2.Document(void 0, opts);
      const ctx = {
        atKey: false,
        atRoot: true,
        directives: doc.directives,
        options: doc.options,
        schema: doc.schema
      };
      const props = resolveProps.resolveProps(start, {
        indicator: "doc-start",
        next: value ?? end?.[0],
        offset,
        onError,
        parentIndent: 0,
        startOnNewline: true
      });
      if (props.found) {
        doc.directives.docStart = true;
        if (value && (value.type === "block-map" || value.type === "block-seq") && !props.hasNewline)
          onError(props.end, "MISSING_CHAR", "Block collection cannot start on same line with directives-end marker");
      }
      doc.contents = value ? composeNode.composeNode(ctx, value, props, onError) : composeNode.composeEmptyNode(ctx, props.end, start, null, props, onError);
      const contentEnd = doc.contents.range[2];
      const re = resolveEnd.resolveEnd(end, contentEnd, false, onError);
      if (re.comment)
        doc.comment = re.comment;
      doc.range = [offset, contentEnd, re.offset];
      return doc;
    }
    __name(composeDoc, "composeDoc");
    exports.composeDoc = composeDoc;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/composer.js
var require_composer = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/composer.js"(exports) {
    "use strict";
    var node_process = __require("process");
    var directives = require_directives();
    var Document2 = require_Document();
    var errors = require_errors();
    var identity = require_identity();
    var composeDoc = require_compose_doc();
    var resolveEnd = require_resolve_end();
    function getErrorPos(src) {
      if (typeof src === "number")
        return [src, src + 1];
      if (Array.isArray(src))
        return src.length === 2 ? src : [src[0], src[1]];
      const { offset, source } = src;
      return [offset, offset + (typeof source === "string" ? source.length : 1)];
    }
    __name(getErrorPos, "getErrorPos");
    function parsePrelude(prelude) {
      let comment = "";
      let atComment = false;
      let afterEmptyLine = false;
      for (let i = 0; i < prelude.length; ++i) {
        const source = prelude[i];
        switch (source[0]) {
          case "#":
            comment += (comment === "" ? "" : afterEmptyLine ? "\n\n" : "\n") + (source.substring(1) || " ");
            atComment = true;
            afterEmptyLine = false;
            break;
          case "%":
            if (prelude[i + 1]?.[0] !== "#")
              i += 1;
            atComment = false;
            break;
          default:
            if (!atComment)
              afterEmptyLine = true;
            atComment = false;
        }
      }
      return { comment, afterEmptyLine };
    }
    __name(parsePrelude, "parsePrelude");
    var Composer = class {
      static {
        __name(this, "Composer");
      }
      constructor(options = {}) {
        this.doc = null;
        this.atDirectives = false;
        this.prelude = [];
        this.errors = [];
        this.warnings = [];
        this.onError = (source, code, message, warning) => {
          const pos = getErrorPos(source);
          if (warning)
            this.warnings.push(new errors.YAMLWarning(pos, code, message));
          else
            this.errors.push(new errors.YAMLParseError(pos, code, message));
        };
        this.directives = new directives.Directives({ version: options.version || "1.2" });
        this.options = options;
      }
      decorate(doc, afterDoc) {
        const { comment, afterEmptyLine } = parsePrelude(this.prelude);
        if (comment) {
          const dc = doc.contents;
          if (afterDoc) {
            doc.comment = doc.comment ? `${doc.comment}
${comment}` : comment;
          } else if (afterEmptyLine || doc.directives.docStart || !dc) {
            doc.commentBefore = comment;
          } else if (identity.isCollection(dc) && !dc.flow && dc.items.length > 0) {
            let it = dc.items[0];
            if (identity.isPair(it))
              it = it.key;
            const cb = it.commentBefore;
            it.commentBefore = cb ? `${comment}
${cb}` : comment;
          } else {
            const cb = dc.commentBefore;
            dc.commentBefore = cb ? `${comment}
${cb}` : comment;
          }
        }
        if (afterDoc) {
          for (let i = 0; i < this.errors.length; ++i)
            doc.errors.push(this.errors[i]);
          for (let i = 0; i < this.warnings.length; ++i)
            doc.warnings.push(this.warnings[i]);
        } else {
          doc.errors = this.errors;
          doc.warnings = this.warnings;
        }
        this.prelude = [];
        this.errors = [];
        this.warnings = [];
      }
      /**
       * Current stream status information.
       *
       * Mostly useful at the end of input for an empty stream.
       */
      streamInfo() {
        return {
          comment: parsePrelude(this.prelude).comment,
          directives: this.directives,
          errors: this.errors,
          warnings: this.warnings
        };
      }
      /**
       * Compose tokens into documents.
       *
       * @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
       * @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
       */
      *compose(tokens, forceDoc = false, endOffset = -1) {
        for (const token of tokens)
          yield* this.next(token);
        yield* this.end(forceDoc, endOffset);
      }
      /** Advance the composer by one CST token. */
      *next(token) {
        if (node_process.env.LOG_STREAM)
          console.dir(token, { depth: null });
        switch (token.type) {
          case "directive":
            this.directives.add(token.source, (offset, message, warning) => {
              const pos = getErrorPos(token);
              pos[0] += offset;
              this.onError(pos, "BAD_DIRECTIVE", message, warning);
            });
            this.prelude.push(token.source);
            this.atDirectives = true;
            break;
          case "document": {
            const doc = composeDoc.composeDoc(this.options, this.directives, token, this.onError);
            if (this.atDirectives && !doc.directives.docStart)
              this.onError(token, "MISSING_CHAR", "Missing directives-end/doc-start indicator line");
            this.decorate(doc, false);
            if (this.doc)
              yield this.doc;
            this.doc = doc;
            this.atDirectives = false;
            break;
          }
          case "byte-order-mark":
          case "space":
            break;
          case "comment":
          case "newline":
            this.prelude.push(token.source);
            break;
          case "error": {
            const msg = token.source ? `${token.message}: ${JSON.stringify(token.source)}` : token.message;
            const error = new errors.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg);
            if (this.atDirectives || !this.doc)
              this.errors.push(error);
            else
              this.doc.errors.push(error);
            break;
          }
          case "doc-end": {
            if (!this.doc) {
              const msg = "Unexpected doc-end without preceding document";
              this.errors.push(new errors.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg));
              break;
            }
            this.doc.directives.docEnd = true;
            const end = resolveEnd.resolveEnd(token.end, token.offset + token.source.length, this.doc.options.strict, this.onError);
            this.decorate(this.doc, true);
            if (end.comment) {
              const dc = this.doc.comment;
              this.doc.comment = dc ? `${dc}
${end.comment}` : end.comment;
            }
            this.doc.range[2] = end.offset;
            break;
          }
          default:
            this.errors.push(new errors.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", `Unsupported token ${token.type}`));
        }
      }
      /**
       * Call at end of input to yield any remaining document.
       *
       * @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
       * @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
       */
      *end(forceDoc = false, endOffset = -1) {
        if (this.doc) {
          this.decorate(this.doc, true);
          yield this.doc;
          this.doc = null;
        } else if (forceDoc) {
          const opts = Object.assign({ _directives: this.directives }, this.options);
          const doc = new Document2.Document(void 0, opts);
          if (this.atDirectives)
            this.onError(endOffset, "MISSING_CHAR", "Missing directives-end indicator line");
          doc.range = [0, endOffset, endOffset];
          this.decorate(doc, false);
          yield doc;
        }
      }
    };
    exports.Composer = Composer;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/cst-scalar.js
var require_cst_scalar = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/cst-scalar.js"(exports) {
    "use strict";
    var resolveBlockScalar = require_resolve_block_scalar();
    var resolveFlowScalar = require_resolve_flow_scalar();
    var errors = require_errors();
    var stringifyString = require_stringifyString();
    function resolveAsScalar(token, strict = true, onError) {
      if (token) {
        const _onError = /* @__PURE__ */ __name((pos, code, message) => {
          const offset = typeof pos === "number" ? pos : Array.isArray(pos) ? pos[0] : pos.offset;
          if (onError)
            onError(offset, code, message);
          else
            throw new errors.YAMLParseError([offset, offset + 1], code, message);
        }, "_onError");
        switch (token.type) {
          case "scalar":
          case "single-quoted-scalar":
          case "double-quoted-scalar":
            return resolveFlowScalar.resolveFlowScalar(token, strict, _onError);
          case "block-scalar":
            return resolveBlockScalar.resolveBlockScalar({ options: { strict } }, token, _onError);
        }
      }
      return null;
    }
    __name(resolveAsScalar, "resolveAsScalar");
    function createScalarToken(value, context) {
      const { implicitKey = false, indent, inFlow = false, offset = -1, type = "PLAIN" } = context;
      const source = stringifyString.stringifyString({ type, value }, {
        implicitKey,
        indent: indent > 0 ? " ".repeat(indent) : "",
        inFlow,
        options: { blockQuote: true, lineWidth: -1 }
      });
      const end = context.end ?? [
        { type: "newline", offset: -1, indent, source: "\n" }
      ];
      switch (source[0]) {
        case "|":
        case ">": {
          const he = source.indexOf("\n");
          const head = source.substring(0, he);
          const body = source.substring(he + 1) + "\n";
          const props = [
            { type: "block-scalar-header", offset, indent, source: head }
          ];
          if (!addEndtoBlockProps(props, end))
            props.push({ type: "newline", offset: -1, indent, source: "\n" });
          return { type: "block-scalar", offset, indent, props, source: body };
        }
        case '"':
          return { type: "double-quoted-scalar", offset, indent, source, end };
        case "'":
          return { type: "single-quoted-scalar", offset, indent, source, end };
        default:
          return { type: "scalar", offset, indent, source, end };
      }
    }
    __name(createScalarToken, "createScalarToken");
    function setScalarValue(token, value, context = {}) {
      let { afterKey = false, implicitKey = false, inFlow = false, type } = context;
      let indent = "indent" in token ? token.indent : null;
      if (afterKey && typeof indent === "number")
        indent += 2;
      if (!type)
        switch (token.type) {
          case "single-quoted-scalar":
            type = "QUOTE_SINGLE";
            break;
          case "double-quoted-scalar":
            type = "QUOTE_DOUBLE";
            break;
          case "block-scalar": {
            const header = token.props[0];
            if (header.type !== "block-scalar-header")
              throw new Error("Invalid block scalar header");
            type = header.source[0] === ">" ? "BLOCK_FOLDED" : "BLOCK_LITERAL";
            break;
          }
          default:
            type = "PLAIN";
        }
      const source = stringifyString.stringifyString({ type, value }, {
        implicitKey: implicitKey || indent === null,
        indent: indent !== null && indent > 0 ? " ".repeat(indent) : "",
        inFlow,
        options: { blockQuote: true, lineWidth: -1 }
      });
      switch (source[0]) {
        case "|":
        case ">":
          setBlockScalarValue(token, source);
          break;
        case '"':
          setFlowScalarValue(token, source, "double-quoted-scalar");
          break;
        case "'":
          setFlowScalarValue(token, source, "single-quoted-scalar");
          break;
        default:
          setFlowScalarValue(token, source, "scalar");
      }
    }
    __name(setScalarValue, "setScalarValue");
    function setBlockScalarValue(token, source) {
      const he = source.indexOf("\n");
      const head = source.substring(0, he);
      const body = source.substring(he + 1) + "\n";
      if (token.type === "block-scalar") {
        const header = token.props[0];
        if (header.type !== "block-scalar-header")
          throw new Error("Invalid block scalar header");
        header.source = head;
        token.source = body;
      } else {
        const { offset } = token;
        const indent = "indent" in token ? token.indent : -1;
        const props = [
          { type: "block-scalar-header", offset, indent, source: head }
        ];
        if (!addEndtoBlockProps(props, "end" in token ? token.end : void 0))
          props.push({ type: "newline", offset: -1, indent, source: "\n" });
        for (const key of Object.keys(token))
          if (key !== "type" && key !== "offset")
            delete token[key];
        Object.assign(token, { type: "block-scalar", indent, props, source: body });
      }
    }
    __name(setBlockScalarValue, "setBlockScalarValue");
    function addEndtoBlockProps(props, end) {
      if (end)
        for (const st of end)
          switch (st.type) {
            case "space":
            case "comment":
              props.push(st);
              break;
            case "newline":
              props.push(st);
              return true;
          }
      return false;
    }
    __name(addEndtoBlockProps, "addEndtoBlockProps");
    function setFlowScalarValue(token, source, type) {
      switch (token.type) {
        case "scalar":
        case "double-quoted-scalar":
        case "single-quoted-scalar":
          token.type = type;
          token.source = source;
          break;
        case "block-scalar": {
          const end = token.props.slice(1);
          let oa = source.length;
          if (token.props[0].type === "block-scalar-header")
            oa -= token.props[0].source.length;
          for (const tok of end)
            tok.offset += oa;
          delete token.props;
          Object.assign(token, { type, source, end });
          break;
        }
        case "block-map":
        case "block-seq": {
          const offset = token.offset + source.length;
          const nl = { type: "newline", offset, indent: token.indent, source: "\n" };
          delete token.items;
          Object.assign(token, { type, source, end: [nl] });
          break;
        }
        default: {
          const indent = "indent" in token ? token.indent : -1;
          const end = "end" in token && Array.isArray(token.end) ? token.end.filter((st) => st.type === "space" || st.type === "comment" || st.type === "newline") : [];
          for (const key of Object.keys(token))
            if (key !== "type" && key !== "offset")
              delete token[key];
          Object.assign(token, { type, indent, source, end });
        }
      }
    }
    __name(setFlowScalarValue, "setFlowScalarValue");
    exports.createScalarToken = createScalarToken;
    exports.resolveAsScalar = resolveAsScalar;
    exports.setScalarValue = setScalarValue;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/cst-stringify.js
var require_cst_stringify = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/cst-stringify.js"(exports) {
    "use strict";
    var stringify = /* @__PURE__ */ __name((cst) => "type" in cst ? stringifyToken(cst) : stringifyItem(cst), "stringify");
    function stringifyToken(token) {
      switch (token.type) {
        case "block-scalar": {
          let res = "";
          for (const tok of token.props)
            res += stringifyToken(tok);
          return res + token.source;
        }
        case "block-map":
        case "block-seq": {
          let res = "";
          for (const item of token.items)
            res += stringifyItem(item);
          return res;
        }
        case "flow-collection": {
          let res = token.start.source;
          for (const item of token.items)
            res += stringifyItem(item);
          for (const st of token.end)
            res += st.source;
          return res;
        }
        case "document": {
          let res = stringifyItem(token);
          if (token.end)
            for (const st of token.end)
              res += st.source;
          return res;
        }
        default: {
          let res = token.source;
          if ("end" in token && token.end)
            for (const st of token.end)
              res += st.source;
          return res;
        }
      }
    }
    __name(stringifyToken, "stringifyToken");
    function stringifyItem({ start, key, sep, value }) {
      let res = "";
      for (const st of start)
        res += st.source;
      if (key)
        res += stringifyToken(key);
      if (sep)
        for (const st of sep)
          res += st.source;
      if (value)
        res += stringifyToken(value);
      return res;
    }
    __name(stringifyItem, "stringifyItem");
    exports.stringify = stringify;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/cst-visit.js
var require_cst_visit = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/cst-visit.js"(exports) {
    "use strict";
    var BREAK = /* @__PURE__ */ Symbol("break visit");
    var SKIP = /* @__PURE__ */ Symbol("skip children");
    var REMOVE = /* @__PURE__ */ Symbol("remove item");
    function visit(cst, visitor) {
      if ("type" in cst && cst.type === "document")
        cst = { start: cst.start, value: cst.value };
      _visit(Object.freeze([]), cst, visitor);
    }
    __name(visit, "visit");
    visit.BREAK = BREAK;
    visit.SKIP = SKIP;
    visit.REMOVE = REMOVE;
    visit.itemAtPath = (cst, path10) => {
      let item = cst;
      for (const [field, index] of path10) {
        const tok = item?.[field];
        if (tok && "items" in tok) {
          item = tok.items[index];
        } else
          return void 0;
      }
      return item;
    };
    visit.parentCollection = (cst, path10) => {
      const parent = visit.itemAtPath(cst, path10.slice(0, -1));
      const field = path10[path10.length - 1][0];
      const coll = parent?.[field];
      if (coll && "items" in coll)
        return coll;
      throw new Error("Parent collection not found");
    };
    function _visit(path10, item, visitor) {
      let ctrl = visitor(item, path10);
      if (typeof ctrl === "symbol")
        return ctrl;
      for (const field of ["key", "value"]) {
        const token = item[field];
        if (token && "items" in token) {
          for (let i = 0; i < token.items.length; ++i) {
            const ci = _visit(Object.freeze(path10.concat([[field, i]])), token.items[i], visitor);
            if (typeof ci === "number")
              i = ci - 1;
            else if (ci === BREAK)
              return BREAK;
            else if (ci === REMOVE) {
              token.items.splice(i, 1);
              i -= 1;
            }
          }
          if (typeof ctrl === "function" && field === "key")
            ctrl = ctrl(item, path10);
        }
      }
      return typeof ctrl === "function" ? ctrl(item, path10) : ctrl;
    }
    __name(_visit, "_visit");
    exports.visit = visit;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/cst.js
var require_cst = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/cst.js"(exports) {
    "use strict";
    var cstScalar = require_cst_scalar();
    var cstStringify = require_cst_stringify();
    var cstVisit = require_cst_visit();
    var BOM = "\uFEFF";
    var DOCUMENT = "";
    var FLOW_END = "";
    var SCALAR = "";
    var isCollection2 = /* @__PURE__ */ __name((token) => !!token && "items" in token, "isCollection");
    var isScalar2 = /* @__PURE__ */ __name((token) => !!token && (token.type === "scalar" || token.type === "single-quoted-scalar" || token.type === "double-quoted-scalar" || token.type === "block-scalar"), "isScalar");
    function prettyToken(token) {
      switch (token) {
        case BOM:
          return "<BOM>";
        case DOCUMENT:
          return "<DOC>";
        case FLOW_END:
          return "<FLOW_END>";
        case SCALAR:
          return "<SCALAR>";
        default:
          return JSON.stringify(token);
      }
    }
    __name(prettyToken, "prettyToken");
    function tokenType(source) {
      switch (source) {
        case BOM:
          return "byte-order-mark";
        case DOCUMENT:
          return "doc-mode";
        case FLOW_END:
          return "flow-error-end";
        case SCALAR:
          return "scalar";
        case "---":
          return "doc-start";
        case "...":
          return "doc-end";
        case "":
        case "\n":
        case "\r\n":
          return "newline";
        case "-":
          return "seq-item-ind";
        case "?":
          return "explicit-key-ind";
        case ":":
          return "map-value-ind";
        case "{":
          return "flow-map-start";
        case "}":
          return "flow-map-end";
        case "[":
          return "flow-seq-start";
        case "]":
          return "flow-seq-end";
        case ",":
          return "comma";
      }
      switch (source[0]) {
        case " ":
        case "	":
          return "space";
        case "#":
          return "comment";
        case "%":
          return "directive-line";
        case "*":
          return "alias";
        case "&":
          return "anchor";
        case "!":
          return "tag";
        case "'":
          return "single-quoted-scalar";
        case '"':
          return "double-quoted-scalar";
        case "|":
        case ">":
          return "block-scalar-header";
      }
      return null;
    }
    __name(tokenType, "tokenType");
    exports.createScalarToken = cstScalar.createScalarToken;
    exports.resolveAsScalar = cstScalar.resolveAsScalar;
    exports.setScalarValue = cstScalar.setScalarValue;
    exports.stringify = cstStringify.stringify;
    exports.visit = cstVisit.visit;
    exports.BOM = BOM;
    exports.DOCUMENT = DOCUMENT;
    exports.FLOW_END = FLOW_END;
    exports.SCALAR = SCALAR;
    exports.isCollection = isCollection2;
    exports.isScalar = isScalar2;
    exports.prettyToken = prettyToken;
    exports.tokenType = tokenType;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/lexer.js
var require_lexer = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/lexer.js"(exports) {
    "use strict";
    var cst = require_cst();
    function isEmpty(ch) {
      switch (ch) {
        case void 0:
        case " ":
        case "\n":
        case "\r":
        case "	":
          return true;
        default:
          return false;
      }
    }
    __name(isEmpty, "isEmpty");
    var hexDigits = new Set("0123456789ABCDEFabcdef");
    var tagChars = new Set("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-#;/?:@&=+$_.!~*'()");
    var flowIndicatorChars = new Set(",[]{}");
    var invalidAnchorChars = new Set(" ,[]{}\n\r	");
    var isNotAnchorChar = /* @__PURE__ */ __name((ch) => !ch || invalidAnchorChars.has(ch), "isNotAnchorChar");
    var Lexer = class {
      static {
        __name(this, "Lexer");
      }
      constructor() {
        this.atEnd = false;
        this.blockScalarIndent = -1;
        this.blockScalarKeep = false;
        this.buffer = "";
        this.flowKey = false;
        this.flowLevel = 0;
        this.indentNext = 0;
        this.indentValue = 0;
        this.lineEndPos = null;
        this.next = null;
        this.pos = 0;
      }
      /**
       * Generate YAML tokens from the `source` string. If `incomplete`,
       * a part of the last line may be left as a buffer for the next call.
       *
       * @returns A generator of lexical tokens
       */
      *lex(source, incomplete = false) {
        if (source) {
          if (typeof source !== "string")
            throw TypeError("source is not a string");
          this.buffer = this.buffer ? this.buffer + source : source;
          this.lineEndPos = null;
        }
        this.atEnd = !incomplete;
        let next = this.next ?? "stream";
        while (next && (incomplete || this.hasChars(1)))
          next = yield* this.parseNext(next);
      }
      atLineEnd() {
        let i = this.pos;
        let ch = this.buffer[i];
        while (ch === " " || ch === "	")
          ch = this.buffer[++i];
        if (!ch || ch === "#" || ch === "\n")
          return true;
        if (ch === "\r")
          return this.buffer[i + 1] === "\n";
        return false;
      }
      charAt(n) {
        return this.buffer[this.pos + n];
      }
      continueScalar(offset) {
        let ch = this.buffer[offset];
        if (this.indentNext > 0) {
          let indent = 0;
          while (ch === " ")
            ch = this.buffer[++indent + offset];
          if (ch === "\r") {
            const next = this.buffer[indent + offset + 1];
            if (next === "\n" || !next && !this.atEnd)
              return offset + indent + 1;
          }
          return ch === "\n" || indent >= this.indentNext || !ch && !this.atEnd ? offset + indent : -1;
        }
        if (ch === "-" || ch === ".") {
          const dt = this.buffer.substr(offset, 3);
          if ((dt === "---" || dt === "...") && isEmpty(this.buffer[offset + 3]))
            return -1;
        }
        return offset;
      }
      getLine() {
        let end = this.lineEndPos;
        if (typeof end !== "number" || end !== -1 && end < this.pos) {
          end = this.buffer.indexOf("\n", this.pos);
          this.lineEndPos = end;
        }
        if (end === -1)
          return this.atEnd ? this.buffer.substring(this.pos) : null;
        if (this.buffer[end - 1] === "\r")
          end -= 1;
        return this.buffer.substring(this.pos, end);
      }
      hasChars(n) {
        return this.pos + n <= this.buffer.length;
      }
      setNext(state) {
        this.buffer = this.buffer.substring(this.pos);
        this.pos = 0;
        this.lineEndPos = null;
        this.next = state;
        return null;
      }
      peek(n) {
        return this.buffer.substr(this.pos, n);
      }
      *parseNext(next) {
        switch (next) {
          case "stream":
            return yield* this.parseStream();
          case "line-start":
            return yield* this.parseLineStart();
          case "block-start":
            return yield* this.parseBlockStart();
          case "doc":
            return yield* this.parseDocument();
          case "flow":
            return yield* this.parseFlowCollection();
          case "quoted-scalar":
            return yield* this.parseQuotedScalar();
          case "block-scalar":
            return yield* this.parseBlockScalar();
          case "plain-scalar":
            return yield* this.parsePlainScalar();
        }
      }
      *parseStream() {
        let line = this.getLine();
        if (line === null)
          return this.setNext("stream");
        if (line[0] === cst.BOM) {
          yield* this.pushCount(1);
          line = line.substring(1);
        }
        if (line[0] === "%") {
          let dirEnd = line.length;
          let cs = line.indexOf("#");
          while (cs !== -1) {
            const ch = line[cs - 1];
            if (ch === " " || ch === "	") {
              dirEnd = cs - 1;
              break;
            } else {
              cs = line.indexOf("#", cs + 1);
            }
          }
          while (true) {
            const ch = line[dirEnd - 1];
            if (ch === " " || ch === "	")
              dirEnd -= 1;
            else
              break;
          }
          const n = (yield* this.pushCount(dirEnd)) + (yield* this.pushSpaces(true));
          yield* this.pushCount(line.length - n);
          this.pushNewline();
          return "stream";
        }
        if (this.atLineEnd()) {
          const sp = yield* this.pushSpaces(true);
          yield* this.pushCount(line.length - sp);
          yield* this.pushNewline();
          return "stream";
        }
        yield cst.DOCUMENT;
        return yield* this.parseLineStart();
      }
      *parseLineStart() {
        const ch = this.charAt(0);
        if (!ch && !this.atEnd)
          return this.setNext("line-start");
        if (ch === "-" || ch === ".") {
          if (!this.atEnd && !this.hasChars(4))
            return this.setNext("line-start");
          const s = this.peek(3);
          if ((s === "---" || s === "...") && isEmpty(this.charAt(3))) {
            yield* this.pushCount(3);
            this.indentValue = 0;
            this.indentNext = 0;
            return s === "---" ? "doc" : "stream";
          }
        }
        this.indentValue = yield* this.pushSpaces(false);
        if (this.indentNext > this.indentValue && !isEmpty(this.charAt(1)))
          this.indentNext = this.indentValue;
        return yield* this.parseBlockStart();
      }
      *parseBlockStart() {
        const [ch0, ch1] = this.peek(2);
        if (!ch1 && !this.atEnd)
          return this.setNext("block-start");
        if ((ch0 === "-" || ch0 === "?" || ch0 === ":") && isEmpty(ch1)) {
          const n = (yield* this.pushCount(1)) + (yield* this.pushSpaces(true));
          this.indentNext = this.indentValue + 1;
          this.indentValue += n;
          return "block-start";
        }
        return "doc";
      }
      *parseDocument() {
        yield* this.pushSpaces(true);
        const line = this.getLine();
        if (line === null)
          return this.setNext("doc");
        let n = yield* this.pushIndicators();
        switch (line[n]) {
          case "#":
            yield* this.pushCount(line.length - n);
          // fallthrough
          case void 0:
            yield* this.pushNewline();
            return yield* this.parseLineStart();
          case "{":
          case "[":
            yield* this.pushCount(1);
            this.flowKey = false;
            this.flowLevel = 1;
            return "flow";
          case "}":
          case "]":
            yield* this.pushCount(1);
            return "doc";
          case "*":
            yield* this.pushUntil(isNotAnchorChar);
            return "doc";
          case '"':
          case "'":
            return yield* this.parseQuotedScalar();
          case "|":
          case ">":
            n += yield* this.parseBlockScalarHeader();
            n += yield* this.pushSpaces(true);
            yield* this.pushCount(line.length - n);
            yield* this.pushNewline();
            return yield* this.parseBlockScalar();
          default:
            return yield* this.parsePlainScalar();
        }
      }
      *parseFlowCollection() {
        let nl, sp;
        let indent = -1;
        do {
          nl = yield* this.pushNewline();
          if (nl > 0) {
            sp = yield* this.pushSpaces(false);
            this.indentValue = indent = sp;
          } else {
            sp = 0;
          }
          sp += yield* this.pushSpaces(true);
        } while (nl + sp > 0);
        const line = this.getLine();
        if (line === null)
          return this.setNext("flow");
        if (indent !== -1 && indent < this.indentNext && line[0] !== "#" || indent === 0 && (line.startsWith("---") || line.startsWith("...")) && isEmpty(line[3])) {
          const atFlowEndMarker = indent === this.indentNext - 1 && this.flowLevel === 1 && (line[0] === "]" || line[0] === "}");
          if (!atFlowEndMarker) {
            this.flowLevel = 0;
            yield cst.FLOW_END;
            return yield* this.parseLineStart();
          }
        }
        let n = 0;
        while (line[n] === ",") {
          n += yield* this.pushCount(1);
          n += yield* this.pushSpaces(true);
          this.flowKey = false;
        }
        n += yield* this.pushIndicators();
        switch (line[n]) {
          case void 0:
            return "flow";
          case "#":
            yield* this.pushCount(line.length - n);
            return "flow";
          case "{":
          case "[":
            yield* this.pushCount(1);
            this.flowKey = false;
            this.flowLevel += 1;
            return "flow";
          case "}":
          case "]":
            yield* this.pushCount(1);
            this.flowKey = true;
            this.flowLevel -= 1;
            return this.flowLevel ? "flow" : "doc";
          case "*":
            yield* this.pushUntil(isNotAnchorChar);
            return "flow";
          case '"':
          case "'":
            this.flowKey = true;
            return yield* this.parseQuotedScalar();
          case ":": {
            const next = this.charAt(1);
            if (this.flowKey || isEmpty(next) || next === ",") {
              this.flowKey = false;
              yield* this.pushCount(1);
              yield* this.pushSpaces(true);
              return "flow";
            }
          }
          // fallthrough
          default:
            this.flowKey = false;
            return yield* this.parsePlainScalar();
        }
      }
      *parseQuotedScalar() {
        const quote = this.charAt(0);
        let end = this.buffer.indexOf(quote, this.pos + 1);
        if (quote === "'") {
          while (end !== -1 && this.buffer[end + 1] === "'")
            end = this.buffer.indexOf("'", end + 2);
        } else {
          while (end !== -1) {
            let n = 0;
            while (this.buffer[end - 1 - n] === "\\")
              n += 1;
            if (n % 2 === 0)
              break;
            end = this.buffer.indexOf('"', end + 1);
          }
        }
        const qb = this.buffer.substring(0, end);
        let nl = qb.indexOf("\n", this.pos);
        if (nl !== -1) {
          while (nl !== -1) {
            const cs = this.continueScalar(nl + 1);
            if (cs === -1)
              break;
            nl = qb.indexOf("\n", cs);
          }
          if (nl !== -1) {
            end = nl - (qb[nl - 1] === "\r" ? 2 : 1);
          }
        }
        if (end === -1) {
          if (!this.atEnd)
            return this.setNext("quoted-scalar");
          end = this.buffer.length;
        }
        yield* this.pushToIndex(end + 1, false);
        return this.flowLevel ? "flow" : "doc";
      }
      *parseBlockScalarHeader() {
        this.blockScalarIndent = -1;
        this.blockScalarKeep = false;
        let i = this.pos;
        while (true) {
          const ch = this.buffer[++i];
          if (ch === "+")
            this.blockScalarKeep = true;
          else if (ch > "0" && ch <= "9")
            this.blockScalarIndent = Number(ch) - 1;
          else if (ch !== "-")
            break;
        }
        return yield* this.pushUntil((ch) => isEmpty(ch) || ch === "#");
      }
      *parseBlockScalar() {
        let nl = this.pos - 1;
        let indent = 0;
        let ch;
        loop: for (let i2 = this.pos; ch = this.buffer[i2]; ++i2) {
          switch (ch) {
            case " ":
              indent += 1;
              break;
            case "\n":
              nl = i2;
              indent = 0;
              break;
            case "\r": {
              const next = this.buffer[i2 + 1];
              if (!next && !this.atEnd)
                return this.setNext("block-scalar");
              if (next === "\n")
                break;
            }
            // fallthrough
            default:
              break loop;
          }
        }
        if (!ch && !this.atEnd)
          return this.setNext("block-scalar");
        if (indent >= this.indentNext) {
          if (this.blockScalarIndent === -1)
            this.indentNext = indent;
          else {
            this.indentNext = this.blockScalarIndent + (this.indentNext === 0 ? 1 : this.indentNext);
          }
          do {
            const cs = this.continueScalar(nl + 1);
            if (cs === -1)
              break;
            nl = this.buffer.indexOf("\n", cs);
          } while (nl !== -1);
          if (nl === -1) {
            if (!this.atEnd)
              return this.setNext("block-scalar");
            nl = this.buffer.length;
          }
        }
        let i = nl + 1;
        ch = this.buffer[i];
        while (ch === " ")
          ch = this.buffer[++i];
        if (ch === "	") {
          while (ch === "	" || ch === " " || ch === "\r" || ch === "\n")
            ch = this.buffer[++i];
          nl = i - 1;
        } else if (!this.blockScalarKeep) {
          do {
            let i2 = nl - 1;
            let ch2 = this.buffer[i2];
            if (ch2 === "\r")
              ch2 = this.buffer[--i2];
            const lastChar = i2;
            while (ch2 === " ")
              ch2 = this.buffer[--i2];
            if (ch2 === "\n" && i2 >= this.pos && i2 + 1 + indent > lastChar)
              nl = i2;
            else
              break;
          } while (true);
        }
        yield cst.SCALAR;
        yield* this.pushToIndex(nl + 1, true);
        return yield* this.parseLineStart();
      }
      *parsePlainScalar() {
        const inFlow = this.flowLevel > 0;
        let end = this.pos - 1;
        let i = this.pos - 1;
        let ch;
        while (ch = this.buffer[++i]) {
          if (ch === ":") {
            const next = this.buffer[i + 1];
            if (isEmpty(next) || inFlow && flowIndicatorChars.has(next))
              break;
            end = i;
          } else if (isEmpty(ch)) {
            let next = this.buffer[i + 1];
            if (ch === "\r") {
              if (next === "\n") {
                i += 1;
                ch = "\n";
                next = this.buffer[i + 1];
              } else
                end = i;
            }
            if (next === "#" || inFlow && flowIndicatorChars.has(next))
              break;
            if (ch === "\n") {
              const cs = this.continueScalar(i + 1);
              if (cs === -1)
                break;
              i = Math.max(i, cs - 2);
            }
          } else {
            if (inFlow && flowIndicatorChars.has(ch))
              break;
            end = i;
          }
        }
        if (!ch && !this.atEnd)
          return this.setNext("plain-scalar");
        yield cst.SCALAR;
        yield* this.pushToIndex(end + 1, true);
        return inFlow ? "flow" : "doc";
      }
      *pushCount(n) {
        if (n > 0) {
          yield this.buffer.substr(this.pos, n);
          this.pos += n;
          return n;
        }
        return 0;
      }
      *pushToIndex(i, allowEmpty) {
        const s = this.buffer.slice(this.pos, i);
        if (s) {
          yield s;
          this.pos += s.length;
          return s.length;
        } else if (allowEmpty)
          yield "";
        return 0;
      }
      *pushIndicators() {
        let n = 0;
        loop: while (true) {
          switch (this.charAt(0)) {
            case "!":
              n += yield* this.pushTag();
              n += yield* this.pushSpaces(true);
              continue loop;
            case "&":
              n += yield* this.pushUntil(isNotAnchorChar);
              n += yield* this.pushSpaces(true);
              continue loop;
            case "-":
            // this is an error
            case "?":
            // this is an error outside flow collections
            case ":": {
              const inFlow = this.flowLevel > 0;
              const ch1 = this.charAt(1);
              if (isEmpty(ch1) || inFlow && flowIndicatorChars.has(ch1)) {
                if (!inFlow)
                  this.indentNext = this.indentValue + 1;
                else if (this.flowKey)
                  this.flowKey = false;
                n += yield* this.pushCount(1);
                n += yield* this.pushSpaces(true);
                continue loop;
              }
            }
          }
          break loop;
        }
        return n;
      }
      *pushTag() {
        if (this.charAt(1) === "<") {
          let i = this.pos + 2;
          let ch = this.buffer[i];
          while (!isEmpty(ch) && ch !== ">")
            ch = this.buffer[++i];
          return yield* this.pushToIndex(ch === ">" ? i + 1 : i, false);
        } else {
          let i = this.pos + 1;
          let ch = this.buffer[i];
          while (ch) {
            if (tagChars.has(ch))
              ch = this.buffer[++i];
            else if (ch === "%" && hexDigits.has(this.buffer[i + 1]) && hexDigits.has(this.buffer[i + 2])) {
              ch = this.buffer[i += 3];
            } else
              break;
          }
          return yield* this.pushToIndex(i, false);
        }
      }
      *pushNewline() {
        const ch = this.buffer[this.pos];
        if (ch === "\n")
          return yield* this.pushCount(1);
        else if (ch === "\r" && this.charAt(1) === "\n")
          return yield* this.pushCount(2);
        else
          return 0;
      }
      *pushSpaces(allowTabs) {
        let i = this.pos - 1;
        let ch;
        do {
          ch = this.buffer[++i];
        } while (ch === " " || allowTabs && ch === "	");
        const n = i - this.pos;
        if (n > 0) {
          yield this.buffer.substr(this.pos, n);
          this.pos = i;
        }
        return n;
      }
      *pushUntil(test) {
        let i = this.pos;
        let ch = this.buffer[i];
        while (!test(ch))
          ch = this.buffer[++i];
        return yield* this.pushToIndex(i, false);
      }
    };
    exports.Lexer = Lexer;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/line-counter.js
var require_line_counter = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/line-counter.js"(exports) {
    "use strict";
    var LineCounter = class {
      static {
        __name(this, "LineCounter");
      }
      constructor() {
        this.lineStarts = [];
        this.addNewLine = (offset) => this.lineStarts.push(offset);
        this.linePos = (offset) => {
          let low = 0;
          let high = this.lineStarts.length;
          while (low < high) {
            const mid = low + high >> 1;
            if (this.lineStarts[mid] < offset)
              low = mid + 1;
            else
              high = mid;
          }
          if (this.lineStarts[low] === offset)
            return { line: low + 1, col: 1 };
          if (low === 0)
            return { line: 0, col: offset };
          const start = this.lineStarts[low - 1];
          return { line: low, col: offset - start + 1 };
        };
      }
    };
    exports.LineCounter = LineCounter;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/parser.js
var require_parser2 = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/parse/parser.js"(exports) {
    "use strict";
    var node_process = __require("process");
    var cst = require_cst();
    var lexer = require_lexer();
    function includesToken(list3, type) {
      for (let i = 0; i < list3.length; ++i)
        if (list3[i].type === type)
          return true;
      return false;
    }
    __name(includesToken, "includesToken");
    function findNonEmptyIndex(list3) {
      for (let i = 0; i < list3.length; ++i) {
        switch (list3[i].type) {
          case "space":
          case "comment":
          case "newline":
            break;
          default:
            return i;
        }
      }
      return -1;
    }
    __name(findNonEmptyIndex, "findNonEmptyIndex");
    function isFlowToken(token) {
      switch (token?.type) {
        case "alias":
        case "scalar":
        case "single-quoted-scalar":
        case "double-quoted-scalar":
        case "flow-collection":
          return true;
        default:
          return false;
      }
    }
    __name(isFlowToken, "isFlowToken");
    function getPrevProps(parent) {
      switch (parent.type) {
        case "document":
          return parent.start;
        case "block-map": {
          const it = parent.items[parent.items.length - 1];
          return it.sep ?? it.start;
        }
        case "block-seq":
          return parent.items[parent.items.length - 1].start;
        /* istanbul ignore next should not happen */
        default:
          return [];
      }
    }
    __name(getPrevProps, "getPrevProps");
    function getFirstKeyStartProps(prev) {
      if (prev.length === 0)
        return [];
      let i = prev.length;
      loop: while (--i >= 0) {
        switch (prev[i].type) {
          case "doc-start":
          case "explicit-key-ind":
          case "map-value-ind":
          case "seq-item-ind":
          case "newline":
            break loop;
        }
      }
      while (prev[++i]?.type === "space") {
      }
      return prev.splice(i, prev.length);
    }
    __name(getFirstKeyStartProps, "getFirstKeyStartProps");
    function arrayPushArray(target, source) {
      if (source.length < 1e5)
        Array.prototype.push.apply(target, source);
      else
        for (let i = 0; i < source.length; ++i)
          target.push(source[i]);
    }
    __name(arrayPushArray, "arrayPushArray");
    function fixFlowSeqItems(fc) {
      if (fc.start.type === "flow-seq-start") {
        for (const it of fc.items) {
          if (it.sep && !it.value && !includesToken(it.start, "explicit-key-ind") && !includesToken(it.sep, "map-value-ind")) {
            if (it.key)
              it.value = it.key;
            delete it.key;
            if (isFlowToken(it.value)) {
              if (it.value.end)
                arrayPushArray(it.value.end, it.sep);
              else
                it.value.end = it.sep;
            } else
              arrayPushArray(it.start, it.sep);
            delete it.sep;
          }
        }
      }
    }
    __name(fixFlowSeqItems, "fixFlowSeqItems");
    var Parser = class {
      static {
        __name(this, "Parser");
      }
      /**
       * @param onNewLine - If defined, called separately with the start position of
       *   each new line (in `parse()`, including the start of input).
       */
      constructor(onNewLine) {
        this.atNewLine = true;
        this.atScalar = false;
        this.indent = 0;
        this.offset = 0;
        this.onKeyLine = false;
        this.stack = [];
        this.source = "";
        this.type = "";
        this.lexer = new lexer.Lexer();
        this.onNewLine = onNewLine;
      }
      /**
       * Parse `source` as a YAML stream.
       * If `incomplete`, a part of the last line may be left as a buffer for the next call.
       *
       * Errors are not thrown, but yielded as `{ type: 'error', message }` tokens.
       *
       * @returns A generator of tokens representing each directive, document, and other structure.
       */
      *parse(source, incomplete = false) {
        if (this.onNewLine && this.offset === 0)
          this.onNewLine(0);
        for (const lexeme of this.lexer.lex(source, incomplete))
          yield* this.next(lexeme);
        if (!incomplete)
          yield* this.end();
      }
      /**
       * Advance the parser by the `source` of one lexical token.
       */
      *next(source) {
        this.source = source;
        if (node_process.env.LOG_TOKENS)
          console.log("|", cst.prettyToken(source));
        if (this.atScalar) {
          this.atScalar = false;
          yield* this.step();
          this.offset += source.length;
          return;
        }
        const type = cst.tokenType(source);
        if (!type) {
          const message = `Not a YAML token: ${source}`;
          yield* this.pop({ type: "error", offset: this.offset, message, source });
          this.offset += source.length;
        } else if (type === "scalar") {
          this.atNewLine = false;
          this.atScalar = true;
          this.type = "scalar";
        } else {
          this.type = type;
          yield* this.step();
          switch (type) {
            case "newline":
              this.atNewLine = true;
              this.indent = 0;
              if (this.onNewLine)
                this.onNewLine(this.offset + source.length);
              break;
            case "space":
              if (this.atNewLine && source[0] === " ")
                this.indent += source.length;
              break;
            case "explicit-key-ind":
            case "map-value-ind":
            case "seq-item-ind":
              if (this.atNewLine)
                this.indent += source.length;
              break;
            case "doc-mode":
            case "flow-error-end":
              return;
            default:
              this.atNewLine = false;
          }
          this.offset += source.length;
        }
      }
      /** Call at end of input to push out any remaining constructions */
      *end() {
        while (this.stack.length > 0)
          yield* this.pop();
      }
      get sourceToken() {
        const st = {
          type: this.type,
          offset: this.offset,
          indent: this.indent,
          source: this.source
        };
        return st;
      }
      *step() {
        const top = this.peek(1);
        if (this.type === "doc-end" && top?.type !== "doc-end") {
          while (this.stack.length > 0)
            yield* this.pop();
          this.stack.push({
            type: "doc-end",
            offset: this.offset,
            source: this.source
          });
          return;
        }
        if (!top)
          return yield* this.stream();
        switch (top.type) {
          case "document":
            return yield* this.document(top);
          case "alias":
          case "scalar":
          case "single-quoted-scalar":
          case "double-quoted-scalar":
            return yield* this.scalar(top);
          case "block-scalar":
            return yield* this.blockScalar(top);
          case "block-map":
            return yield* this.blockMap(top);
          case "block-seq":
            return yield* this.blockSequence(top);
          case "flow-collection":
            return yield* this.flowCollection(top);
          case "doc-end":
            return yield* this.documentEnd(top);
        }
        yield* this.pop();
      }
      peek(n) {
        return this.stack[this.stack.length - n];
      }
      *pop(error) {
        const token = error ?? this.stack.pop();
        if (!token) {
          const message = "Tried to pop an empty stack";
          yield { type: "error", offset: this.offset, source: "", message };
        } else if (this.stack.length === 0) {
          yield token;
        } else {
          const top = this.peek(1);
          if (token.type === "block-scalar") {
            token.indent = "indent" in top ? top.indent : 0;
          } else if (token.type === "flow-collection" && top.type === "document") {
            token.indent = 0;
          }
          if (token.type === "flow-collection")
            fixFlowSeqItems(token);
          switch (top.type) {
            case "document":
              top.value = token;
              break;
            case "block-scalar":
              top.props.push(token);
              break;
            case "block-map": {
              const it = top.items[top.items.length - 1];
              if (it.value) {
                top.items.push({ start: [], key: token, sep: [] });
                this.onKeyLine = true;
                return;
              } else if (it.sep) {
                it.value = token;
              } else {
                Object.assign(it, { key: token, sep: [] });
                this.onKeyLine = !it.explicitKey;
                return;
              }
              break;
            }
            case "block-seq": {
              const it = top.items[top.items.length - 1];
              if (it.value)
                top.items.push({ start: [], value: token });
              else
                it.value = token;
              break;
            }
            case "flow-collection": {
              const it = top.items[top.items.length - 1];
              if (!it || it.value)
                top.items.push({ start: [], key: token, sep: [] });
              else if (it.sep)
                it.value = token;
              else
                Object.assign(it, { key: token, sep: [] });
              return;
            }
            /* istanbul ignore next should not happen */
            default:
              yield* this.pop();
              yield* this.pop(token);
          }
          if ((top.type === "document" || top.type === "block-map" || top.type === "block-seq") && (token.type === "block-map" || token.type === "block-seq")) {
            const last = token.items[token.items.length - 1];
            if (last && !last.sep && !last.value && last.start.length > 0 && findNonEmptyIndex(last.start) === -1 && (token.indent === 0 || last.start.every((st) => st.type !== "comment" || st.indent < token.indent))) {
              if (top.type === "document")
                top.end = last.start;
              else
                top.items.push({ start: last.start });
              token.items.splice(-1, 1);
            }
          }
        }
      }
      *stream() {
        switch (this.type) {
          case "directive-line":
            yield { type: "directive", offset: this.offset, source: this.source };
            return;
          case "byte-order-mark":
          case "space":
          case "comment":
          case "newline":
            yield this.sourceToken;
            return;
          case "doc-mode":
          case "doc-start": {
            const doc = {
              type: "document",
              offset: this.offset,
              start: []
            };
            if (this.type === "doc-start")
              doc.start.push(this.sourceToken);
            this.stack.push(doc);
            return;
          }
        }
        yield {
          type: "error",
          offset: this.offset,
          message: `Unexpected ${this.type} token in YAML stream`,
          source: this.source
        };
      }
      *document(doc) {
        if (doc.value)
          return yield* this.lineEnd(doc);
        switch (this.type) {
          case "doc-start": {
            if (findNonEmptyIndex(doc.start) !== -1) {
              yield* this.pop();
              yield* this.step();
            } else
              doc.start.push(this.sourceToken);
            return;
          }
          case "anchor":
          case "tag":
          case "space":
          case "comment":
          case "newline":
            doc.start.push(this.sourceToken);
            return;
        }
        const bv = this.startBlockValue(doc);
        if (bv)
          this.stack.push(bv);
        else {
          yield {
            type: "error",
            offset: this.offset,
            message: `Unexpected ${this.type} token in YAML document`,
            source: this.source
          };
        }
      }
      *scalar(scalar) {
        if (this.type === "map-value-ind") {
          const prev = getPrevProps(this.peek(2));
          const start = getFirstKeyStartProps(prev);
          let sep;
          if (scalar.end) {
            sep = scalar.end;
            sep.push(this.sourceToken);
            delete scalar.end;
          } else
            sep = [this.sourceToken];
          const map2 = {
            type: "block-map",
            offset: scalar.offset,
            indent: scalar.indent,
            items: [{ start, key: scalar, sep }]
          };
          this.onKeyLine = true;
          this.stack[this.stack.length - 1] = map2;
        } else
          yield* this.lineEnd(scalar);
      }
      *blockScalar(scalar) {
        switch (this.type) {
          case "space":
          case "comment":
          case "newline":
            scalar.props.push(this.sourceToken);
            return;
          case "scalar":
            scalar.source = this.source;
            this.atNewLine = true;
            this.indent = 0;
            if (this.onNewLine) {
              let nl = this.source.indexOf("\n") + 1;
              while (nl !== 0) {
                this.onNewLine(this.offset + nl);
                nl = this.source.indexOf("\n", nl) + 1;
              }
            }
            yield* this.pop();
            break;
          /* istanbul ignore next should not happen */
          default:
            yield* this.pop();
            yield* this.step();
        }
      }
      *blockMap(map2) {
        const it = map2.items[map2.items.length - 1];
        switch (this.type) {
          case "newline":
            this.onKeyLine = false;
            if (it.value) {
              const end = "end" in it.value ? it.value.end : void 0;
              const last = Array.isArray(end) ? end[end.length - 1] : void 0;
              if (last?.type === "comment")
                end?.push(this.sourceToken);
              else
                map2.items.push({ start: [this.sourceToken] });
            } else if (it.sep) {
              it.sep.push(this.sourceToken);
            } else {
              it.start.push(this.sourceToken);
            }
            return;
          case "space":
          case "comment":
            if (it.value) {
              map2.items.push({ start: [this.sourceToken] });
            } else if (it.sep) {
              it.sep.push(this.sourceToken);
            } else {
              if (this.atIndentedComment(it.start, map2.indent)) {
                const prev = map2.items[map2.items.length - 2];
                const end = prev?.value?.end;
                if (Array.isArray(end)) {
                  arrayPushArray(end, it.start);
                  end.push(this.sourceToken);
                  map2.items.pop();
                  return;
                }
              }
              it.start.push(this.sourceToken);
            }
            return;
        }
        if (this.indent >= map2.indent) {
          const atMapIndent = !this.onKeyLine && this.indent === map2.indent;
          const atNextItem = atMapIndent && (it.sep || it.explicitKey) && this.type !== "seq-item-ind";
          let start = [];
          if (atNextItem && it.sep && !it.value) {
            const nl = [];
            for (let i = 0; i < it.sep.length; ++i) {
              const st = it.sep[i];
              switch (st.type) {
                case "newline":
                  nl.push(i);
                  break;
                case "space":
                  break;
                case "comment":
                  if (st.indent > map2.indent)
                    nl.length = 0;
                  break;
                default:
                  nl.length = 0;
              }
            }
            if (nl.length >= 2)
              start = it.sep.splice(nl[1]);
          }
          switch (this.type) {
            case "anchor":
            case "tag":
              if (atNextItem || it.value) {
                start.push(this.sourceToken);
                map2.items.push({ start });
                this.onKeyLine = true;
              } else if (it.sep) {
                it.sep.push(this.sourceToken);
              } else {
                it.start.push(this.sourceToken);
              }
              return;
            case "explicit-key-ind":
              if (!it.sep && !it.explicitKey) {
                it.start.push(this.sourceToken);
                it.explicitKey = true;
              } else if (atNextItem || it.value) {
                start.push(this.sourceToken);
                map2.items.push({ start, explicitKey: true });
              } else {
                this.stack.push({
                  type: "block-map",
                  offset: this.offset,
                  indent: this.indent,
                  items: [{ start: [this.sourceToken], explicitKey: true }]
                });
              }
              this.onKeyLine = true;
              return;
            case "map-value-ind":
              if (it.explicitKey) {
                if (!it.sep) {
                  if (includesToken(it.start, "newline")) {
                    Object.assign(it, { key: null, sep: [this.sourceToken] });
                  } else {
                    const start2 = getFirstKeyStartProps(it.start);
                    this.stack.push({
                      type: "block-map",
                      offset: this.offset,
                      indent: this.indent,
                      items: [{ start: start2, key: null, sep: [this.sourceToken] }]
                    });
                  }
                } else if (it.value) {
                  map2.items.push({ start: [], key: null, sep: [this.sourceToken] });
                } else if (includesToken(it.sep, "map-value-ind")) {
                  this.stack.push({
                    type: "block-map",
                    offset: this.offset,
                    indent: this.indent,
                    items: [{ start, key: null, sep: [this.sourceToken] }]
                  });
                } else if (isFlowToken(it.key) && !includesToken(it.sep, "newline")) {
                  const start2 = getFirstKeyStartProps(it.start);
                  const key = it.key;
                  const sep = it.sep;
                  sep.push(this.sourceToken);
                  delete it.key;
                  delete it.sep;
                  this.stack.push({
                    type: "block-map",
                    offset: this.offset,
                    indent: this.indent,
                    items: [{ start: start2, key, sep }]
                  });
                } else if (start.length > 0) {
                  it.sep = it.sep.concat(start, this.sourceToken);
                } else {
                  it.sep.push(this.sourceToken);
                }
              } else {
                if (!it.sep) {
                  Object.assign(it, { key: null, sep: [this.sourceToken] });
                } else if (it.value || atNextItem) {
                  map2.items.push({ start, key: null, sep: [this.sourceToken] });
                } else if (includesToken(it.sep, "map-value-ind")) {
                  this.stack.push({
                    type: "block-map",
                    offset: this.offset,
                    indent: this.indent,
                    items: [{ start: [], key: null, sep: [this.sourceToken] }]
                  });
                } else {
                  it.sep.push(this.sourceToken);
                }
              }
              this.onKeyLine = true;
              return;
            case "alias":
            case "scalar":
            case "single-quoted-scalar":
            case "double-quoted-scalar": {
              const fs = this.flowScalar(this.type);
              if (atNextItem || it.value) {
                map2.items.push({ start, key: fs, sep: [] });
                this.onKeyLine = true;
              } else if (it.sep) {
                this.stack.push(fs);
              } else {
                Object.assign(it, { key: fs, sep: [] });
                this.onKeyLine = true;
              }
              return;
            }
            default: {
              const bv = this.startBlockValue(map2);
              if (bv) {
                if (bv.type === "block-seq") {
                  if (!it.explicitKey && it.sep && !includesToken(it.sep, "newline")) {
                    yield* this.pop({
                      type: "error",
                      offset: this.offset,
                      message: "Unexpected block-seq-ind on same line with key",
                      source: this.source
                    });
                    return;
                  }
                } else if (atMapIndent) {
                  map2.items.push({ start });
                }
                this.stack.push(bv);
                return;
              }
            }
          }
        }
        yield* this.pop();
        yield* this.step();
      }
      *blockSequence(seq) {
        const it = seq.items[seq.items.length - 1];
        switch (this.type) {
          case "newline":
            if (it.value) {
              const end = "end" in it.value ? it.value.end : void 0;
              const last = Array.isArray(end) ? end[end.length - 1] : void 0;
              if (last?.type === "comment")
                end?.push(this.sourceToken);
              else
                seq.items.push({ start: [this.sourceToken] });
            } else
              it.start.push(this.sourceToken);
            return;
          case "space":
          case "comment":
            if (it.value)
              seq.items.push({ start: [this.sourceToken] });
            else {
              if (this.atIndentedComment(it.start, seq.indent)) {
                const prev = seq.items[seq.items.length - 2];
                const end = prev?.value?.end;
                if (Array.isArray(end)) {
                  arrayPushArray(end, it.start);
                  end.push(this.sourceToken);
                  seq.items.pop();
                  return;
                }
              }
              it.start.push(this.sourceToken);
            }
            return;
          case "anchor":
          case "tag":
            if (it.value || this.indent <= seq.indent)
              break;
            it.start.push(this.sourceToken);
            return;
          case "seq-item-ind":
            if (this.indent !== seq.indent)
              break;
            if (it.value || includesToken(it.start, "seq-item-ind"))
              seq.items.push({ start: [this.sourceToken] });
            else
              it.start.push(this.sourceToken);
            return;
        }
        if (this.indent > seq.indent) {
          const bv = this.startBlockValue(seq);
          if (bv) {
            this.stack.push(bv);
            return;
          }
        }
        yield* this.pop();
        yield* this.step();
      }
      *flowCollection(fc) {
        const it = fc.items[fc.items.length - 1];
        if (this.type === "flow-error-end") {
          let top;
          do {
            yield* this.pop();
            top = this.peek(1);
          } while (top?.type === "flow-collection");
        } else if (fc.end.length === 0) {
          switch (this.type) {
            case "comma":
            case "explicit-key-ind":
              if (!it || it.sep)
                fc.items.push({ start: [this.sourceToken] });
              else
                it.start.push(this.sourceToken);
              return;
            case "map-value-ind":
              if (!it || it.value)
                fc.items.push({ start: [], key: null, sep: [this.sourceToken] });
              else if (it.sep)
                it.sep.push(this.sourceToken);
              else
                Object.assign(it, { key: null, sep: [this.sourceToken] });
              return;
            case "space":
            case "comment":
            case "newline":
            case "anchor":
            case "tag":
              if (!it || it.value)
                fc.items.push({ start: [this.sourceToken] });
              else if (it.sep)
                it.sep.push(this.sourceToken);
              else
                it.start.push(this.sourceToken);
              return;
            case "alias":
            case "scalar":
            case "single-quoted-scalar":
            case "double-quoted-scalar": {
              const fs = this.flowScalar(this.type);
              if (!it || it.value)
                fc.items.push({ start: [], key: fs, sep: [] });
              else if (it.sep)
                this.stack.push(fs);
              else
                Object.assign(it, { key: fs, sep: [] });
              return;
            }
            case "flow-map-end":
            case "flow-seq-end":
              fc.end.push(this.sourceToken);
              return;
          }
          const bv = this.startBlockValue(fc);
          if (bv)
            this.stack.push(bv);
          else {
            yield* this.pop();
            yield* this.step();
          }
        } else {
          const parent = this.peek(2);
          if (parent.type === "block-map" && (this.type === "map-value-ind" && parent.indent === fc.indent || this.type === "newline" && !parent.items[parent.items.length - 1].sep)) {
            yield* this.pop();
            yield* this.step();
          } else if (this.type === "map-value-ind" && parent.type !== "flow-collection") {
            const prev = getPrevProps(parent);
            const start = getFirstKeyStartProps(prev);
            fixFlowSeqItems(fc);
            const sep = fc.end.splice(1, fc.end.length);
            sep.push(this.sourceToken);
            const map2 = {
              type: "block-map",
              offset: fc.offset,
              indent: fc.indent,
              items: [{ start, key: fc, sep }]
            };
            this.onKeyLine = true;
            this.stack[this.stack.length - 1] = map2;
          } else {
            yield* this.lineEnd(fc);
          }
        }
      }
      flowScalar(type) {
        if (this.onNewLine) {
          let nl = this.source.indexOf("\n") + 1;
          while (nl !== 0) {
            this.onNewLine(this.offset + nl);
            nl = this.source.indexOf("\n", nl) + 1;
          }
        }
        return {
          type,
          offset: this.offset,
          indent: this.indent,
          source: this.source
        };
      }
      startBlockValue(parent) {
        switch (this.type) {
          case "alias":
          case "scalar":
          case "single-quoted-scalar":
          case "double-quoted-scalar":
            return this.flowScalar(this.type);
          case "block-scalar-header":
            return {
              type: "block-scalar",
              offset: this.offset,
              indent: this.indent,
              props: [this.sourceToken],
              source: ""
            };
          case "flow-map-start":
          case "flow-seq-start":
            return {
              type: "flow-collection",
              offset: this.offset,
              indent: this.indent,
              start: this.sourceToken,
              items: [],
              end: []
            };
          case "seq-item-ind":
            return {
              type: "block-seq",
              offset: this.offset,
              indent: this.indent,
              items: [{ start: [this.sourceToken] }]
            };
          case "explicit-key-ind": {
            this.onKeyLine = true;
            const prev = getPrevProps(parent);
            const start = getFirstKeyStartProps(prev);
            start.push(this.sourceToken);
            return {
              type: "block-map",
              offset: this.offset,
              indent: this.indent,
              items: [{ start, explicitKey: true }]
            };
          }
          case "map-value-ind": {
            this.onKeyLine = true;
            const prev = getPrevProps(parent);
            const start = getFirstKeyStartProps(prev);
            return {
              type: "block-map",
              offset: this.offset,
              indent: this.indent,
              items: [{ start, key: null, sep: [this.sourceToken] }]
            };
          }
        }
        return null;
      }
      atIndentedComment(start, indent) {
        if (this.type !== "comment")
          return false;
        if (this.indent <= indent)
          return false;
        return start.every((st) => st.type === "newline" || st.type === "space");
      }
      *documentEnd(docEnd) {
        if (this.type !== "doc-mode") {
          if (docEnd.end)
            docEnd.end.push(this.sourceToken);
          else
            docEnd.end = [this.sourceToken];
          if (this.type === "newline")
            yield* this.pop();
        }
      }
      *lineEnd(token) {
        switch (this.type) {
          case "comma":
          case "doc-start":
          case "doc-end":
          case "flow-seq-end":
          case "flow-map-end":
          case "map-value-ind":
            yield* this.pop();
            yield* this.step();
            break;
          case "newline":
            this.onKeyLine = false;
          // fallthrough
          case "space":
          case "comment":
          default:
            if (token.end)
              token.end.push(this.sourceToken);
            else
              token.end = [this.sourceToken];
            if (this.type === "newline")
              yield* this.pop();
        }
      }
    };
    exports.Parser = Parser;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/public-api.js
var require_public_api = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/public-api.js"(exports) {
    "use strict";
    var composer = require_composer();
    var Document2 = require_Document();
    var errors = require_errors();
    var log = require_log();
    var identity = require_identity();
    var lineCounter = require_line_counter();
    var parser = require_parser2();
    function parseOptions(options) {
      const prettyErrors = options.prettyErrors !== false;
      const lineCounter$1 = options.lineCounter || prettyErrors && new lineCounter.LineCounter() || null;
      return { lineCounter: lineCounter$1, prettyErrors };
    }
    __name(parseOptions, "parseOptions");
    function parseAllDocuments(source, options = {}) {
      const { lineCounter: lineCounter2, prettyErrors } = parseOptions(options);
      const parser$1 = new parser.Parser(lineCounter2?.addNewLine);
      const composer$1 = new composer.Composer(options);
      const docs = Array.from(composer$1.compose(parser$1.parse(source)));
      if (prettyErrors && lineCounter2)
        for (const doc of docs) {
          doc.errors.forEach(errors.prettifyError(source, lineCounter2));
          doc.warnings.forEach(errors.prettifyError(source, lineCounter2));
        }
      if (docs.length > 0)
        return docs;
      return Object.assign([], { empty: true }, composer$1.streamInfo());
    }
    __name(parseAllDocuments, "parseAllDocuments");
    function parseDocument4(source, options = {}) {
      const { lineCounter: lineCounter2, prettyErrors } = parseOptions(options);
      const parser$1 = new parser.Parser(lineCounter2?.addNewLine);
      const composer$1 = new composer.Composer(options);
      let doc = null;
      for (const _doc of composer$1.compose(parser$1.parse(source), true, source.length)) {
        if (!doc)
          doc = _doc;
        else if (doc.options.logLevel !== "silent") {
          doc.errors.push(new errors.YAMLParseError(_doc.range.slice(0, 2), "MULTIPLE_DOCS", "Source contains multiple documents; please use YAML.parseAllDocuments()"));
          break;
        }
      }
      if (prettyErrors && lineCounter2) {
        doc.errors.forEach(errors.prettifyError(source, lineCounter2));
        doc.warnings.forEach(errors.prettifyError(source, lineCounter2));
      }
      return doc;
    }
    __name(parseDocument4, "parseDocument");
    function parse5(src, reviver, options) {
      let _reviver = void 0;
      if (typeof reviver === "function") {
        _reviver = reviver;
      } else if (options === void 0 && reviver && typeof reviver === "object") {
        options = reviver;
      }
      const doc = parseDocument4(src, options);
      if (!doc)
        return null;
      doc.warnings.forEach((warning) => log.warn(doc.options.logLevel, warning));
      if (doc.errors.length > 0) {
        if (doc.options.logLevel !== "silent")
          throw doc.errors[0];
        else
          doc.errors = [];
      }
      return doc.toJS(Object.assign({ reviver: _reviver }, options));
    }
    __name(parse5, "parse");
    function stringify(value, replacer, options) {
      let _replacer = null;
      if (typeof replacer === "function" || Array.isArray(replacer)) {
        _replacer = replacer;
      } else if (options === void 0 && replacer) {
        options = replacer;
      }
      if (typeof options === "string")
        options = options.length;
      if (typeof options === "number") {
        const indent = Math.round(options);
        options = indent < 1 ? void 0 : indent > 8 ? { indent: 8 } : { indent };
      }
      if (value === void 0) {
        const { keepUndefined } = options ?? replacer ?? {};
        if (!keepUndefined)
          return void 0;
      }
      if (identity.isDocument(value) && !_replacer)
        return value.toString(options);
      return new Document2.Document(value, _replacer, options).toString(options);
    }
    __name(stringify, "stringify");
    exports.parse = parse5;
    exports.parseAllDocuments = parseAllDocuments;
    exports.parseDocument = parseDocument4;
    exports.stringify = stringify;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/index.js
var require_dist = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/index.js"(exports) {
    "use strict";
    var composer = require_composer();
    var Document2 = require_Document();
    var Schema = require_Schema();
    var errors = require_errors();
    var Alias = require_Alias();
    var identity = require_identity();
    var Pair = require_Pair();
    var Scalar = require_Scalar();
    var YAMLMap2 = require_YAMLMap();
    var YAMLSeq2 = require_YAMLSeq();
    var cst = require_cst();
    var lexer = require_lexer();
    var lineCounter = require_line_counter();
    var parser = require_parser2();
    var publicApi = require_public_api();
    var visit = require_visit();
    exports.Composer = composer.Composer;
    exports.Document = Document2.Document;
    exports.Schema = Schema.Schema;
    exports.YAMLError = errors.YAMLError;
    exports.YAMLParseError = errors.YAMLParseError;
    exports.YAMLWarning = errors.YAMLWarning;
    exports.Alias = Alias.Alias;
    exports.isAlias = identity.isAlias;
    exports.isCollection = identity.isCollection;
    exports.isDocument = identity.isDocument;
    exports.isMap = identity.isMap;
    exports.isNode = identity.isNode;
    exports.isPair = identity.isPair;
    exports.isScalar = identity.isScalar;
    exports.isSeq = identity.isSeq;
    exports.Pair = Pair.Pair;
    exports.Scalar = Scalar.Scalar;
    exports.YAMLMap = YAMLMap2.YAMLMap;
    exports.YAMLSeq = YAMLSeq2.YAMLSeq;
    exports.CST = cst;
    exports.Lexer = lexer.Lexer;
    exports.LineCounter = lineCounter.LineCounter;
    exports.Parser = parser.Parser;
    exports.parse = publicApi.parse;
    exports.parseAllDocuments = publicApi.parseAllDocuments;
    exports.parseDocument = publicApi.parseDocument;
    exports.stringify = publicApi.stringify;
    exports.visit = visit.visit;
    exports.visitAsync = visit.visitAsync;
  }
});

// src/shared/ndjson.ts
function encode(message) {
  return `${JSON.stringify(message)}
`;
}
function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch (error) {
    throw new NdjsonError(`malformed JSON line: ${error.message}`);
  }
}
var DEFAULT_MAX_LINE_LENGTH, NdjsonError, NdjsonDecoder;
var init_ndjson = __esm({
  "src/shared/ndjson.ts"() {
    "use strict";
    DEFAULT_MAX_LINE_LENGTH = 1024 * 1024;
    NdjsonError = class extends Error {
      static {
        __name(this, "NdjsonError");
      }
      name = "NdjsonError";
    };
    __name(encode, "encode");
    NdjsonDecoder = class {
      static {
        __name(this, "NdjsonDecoder");
      }
      #buffer = "";
      #maxLineLength;
      constructor(maxLineLength = DEFAULT_MAX_LINE_LENGTH) {
        this.#maxLineLength = maxLineLength;
      }
      /**
       * Feeds a chunk and returns the values of every line it completes.
       * Blank lines are skipped. Throws {@link NdjsonError} on a malformed line or
       * when a line exceeds the length limit; the decoder must then be discarded.
       */
      push(chunk) {
        this.#buffer += chunk;
        const values = [];
        let newline = this.#buffer.indexOf("\n");
        while (newline !== -1) {
          const line = this.#buffer.slice(0, newline).trim();
          this.#buffer = this.#buffer.slice(newline + 1);
          if (line.length > this.#maxLineLength) {
            throw new NdjsonError(`line exceeds ${this.#maxLineLength} characters`);
          }
          if (line !== "") {
            values.push(parseLine(line));
          }
          newline = this.#buffer.indexOf("\n");
        }
        if (this.#buffer.length > this.#maxLineLength) {
          throw new NdjsonError(`line exceeds ${this.#maxLineLength} characters`);
        }
        return values;
      }
      /** True when a partial line is buffered (the stream ended mid-message). */
      get hasPartialLine() {
        return this.#buffer.trim() !== "";
      }
    };
    __name(parseLine, "parseLine");
  }
});

// src/shared/telemetry/otlp.ts
function anyValue(value) {
  if (typeof value === "string") {
    return { stringValue: value };
  }
  if (typeof value === "boolean") {
    return { boolValue: value };
  }
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(anyValue) } };
  }
  return { stringValue: "" };
}
function keyValues(attributes) {
  return Object.entries(attributes).filter((entry) => entry[1] !== void 0).map(([key, value]) => ({ key, value: anyValue(value) }));
}
var SEVERITY, BY_SEVERITY;
var init_otlp = __esm({
  "src/shared/telemetry/otlp.ts"() {
    "use strict";
    SEVERITY = { debug: 5, info: 9, warn: 13, error: 17 };
    __name(anyValue, "anyValue");
    __name(keyValues, "keyValues");
    BY_SEVERITY = new Map(
      Object.entries(SEVERITY).map(([level, n]) => [n, level])
    );
  }
});

// src/shared/telemetry/traces.ts
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
function nanos(ms) {
  return `${BigInt(Math.round(ms)) * 1000000n}`;
}
function encodeSpanLine(span, resource, scope2) {
  return JSON.stringify({
    resourceSpans: [
      {
        resource: { attributes: keyValues(resource) },
        scopeSpans: [
          {
            scope: {
              name: scope2.name,
              ...scope2.version !== void 0 && { version: scope2.version }
            },
            spans: [
              {
                traceId: span.traceId,
                spanId: span.spanId,
                ...span.parentSpanId !== void 0 && { parentSpanId: span.parentSpanId },
                ...span.traceState !== void 0 && { traceState: span.traceState },
                name: span.name,
                kind: SPAN_KIND[span.kind],
                startTimeUnixNano: nanos(span.start),
                endTimeUnixNano: nanos(span.end),
                attributes: keyValues(span.attributes),
                // STATUS_CODE_UNSET = 0, OK = 1, ERROR = 2.
                status: span.error === void 0 ? { code: 0 } : { code: 2, message: span.error }
              }
            ]
          }
        ]
      }
    ]
  });
}
function traceContextOf(span) {
  if (!span.recording) {
    return void 0;
  }
  return {
    traceparent: `00-${span.traceId}-${span.spanId}-01`,
    ...span.traceState !== void 0 && { tracestate: span.traceState }
  };
}
function parseTraceContext(traceparent, tracestate) {
  if (typeof traceparent !== "string") {
    return void 0;
  }
  const head = traceparent.length > 55 && traceparent[55] === "-" ? traceparent.slice(0, 55) : traceparent;
  const match = TRACEPARENT.exec(head);
  if (match === null) {
    return void 0;
  }
  const [, version, traceId, spanId] = match;
  if (version === "ff" || version === "00" && head !== traceparent || /^0+$/.test(traceId) || /^0+$/.test(spanId)) {
    return void 0;
  }
  const state = typeof tracestate === "string" && TRACESTATE.test(tracestate) ? tracestate : void 0;
  return { traceId, spanId, ...state !== void 0 && { traceState: state } };
}
function traceContextFields(record) {
  const parsed = parseTraceContext(record.traceparent, record.tracestate);
  if (parsed === void 0) {
    return {};
  }
  return {
    traceparent: record.traceparent,
    ...parsed.traceState !== void 0 && { tracestate: parsed.traceState }
  };
}
var SPAN_KIND, NOOP, Tracer, RecordingSpan, TRACEPARENT, TRACESTATE;
var init_traces = __esm({
  "src/shared/telemetry/traces.ts"() {
    "use strict";
    init_otlp();
    SPAN_KIND = { internal: 1, server: 2, client: 3, producer: 4, consumer: 5 };
    NOOP = {
      traceId: "",
      spanId: "",
      recording: false,
      setAttribute() {
      },
      setAttributes() {
      },
      updateName() {
      },
      fail() {
      },
      end() {
      }
    };
    Tracer = class {
      static {
        __name(this, "Tracer");
      }
      #options;
      #current = new AsyncLocalStorage();
      constructor(options) {
        this.#options = options;
      }
      get enabled() {
        return this.#options.enabled;
      }
      /** The span current in this async call chain, if any. */
      get current() {
        return this.#options.enabled ? this.#current.getStore() : void 0;
      }
      /** The current span's trace context, to pass on to another process; none when not tracing. */
      currentContext() {
        const span = this.current;
        return span === void 0 ? void 0 : traceContextOf(span);
      }
      start(name, options = {}) {
        if (!this.#options.enabled) {
          return NOOP;
        }
        const parent = options.parent === void 0 ? this.#current.getStore() : options.parent;
        const linked = parent === null || parent === void 0 || "recording" in parent && !parent.recording ? void 0 : parent;
        return new RecordingSpan(
          name,
          options.kind ?? "internal",
          linked?.traceId ?? randomBytes(16).toString("hex"),
          linked?.spanId,
          linked?.traceState,
          options.attributes ?? {},
          this.#options
        );
      }
      /** Runs `fn` with `span` as the current span. */
      run(span, fn) {
        return span.recording ? this.#current.run(span, fn) : fn();
      }
      /**
       * Runs `fn` with no current span: work that outlives the span it was started in (a session's
       * life after its start's span) is not its child.
       */
      outside(fn) {
        return this.#options.enabled ? this.#current.exit(fn) : fn();
      }
      /**
       * Runs `fn` inside a new span that ends when it settles, failed when it
       * throws. Disabled, it is a plain call.
       */
      async withSpan(name, options, fn) {
        if (!this.#options.enabled) {
          return fn(NOOP);
        }
        const span = this.start(name, options);
        try {
          return await this.#current.run(span, () => fn(span));
        } catch (error) {
          span.fail(error.message ?? String(error));
          throw error;
        } finally {
          span.end();
        }
      }
    };
    RecordingSpan = class {
      constructor(name, kind, traceId, parentSpanId, traceState, attributes, options) {
        this.name = name;
        this.kind = kind;
        this.traceId = traceId;
        this.parentSpanId = parentSpanId;
        this.traceState = traceState;
        this.options = options;
        this.#attributes = { ...attributes };
        this.#start = (options.now ?? Date.now)();
      }
      name;
      kind;
      traceId;
      parentSpanId;
      traceState;
      options;
      static {
        __name(this, "RecordingSpan");
      }
      recording = true;
      spanId = randomBytes(8).toString("hex");
      #attributes;
      #start;
      #error;
      #ended = false;
      setAttribute(key, value) {
        this.#attributes[key] = value;
      }
      setAttributes(attributes) {
        Object.assign(this.#attributes, attributes);
      }
      updateName(name) {
        this.name = name;
      }
      fail(message) {
        this.#error = message.slice(0, 300);
      }
      end() {
        if (this.#ended) {
          return;
        }
        this.#ended = true;
        const redact = this.options.redact ?? ((text3) => text3);
        const attributes = {};
        for (const [key, value] of Object.entries(this.#attributes)) {
          if (value !== void 0) {
            attributes[key] = typeof value === "string" ? redact(value) : value;
          }
        }
        try {
          this.options.sink?.({
            traceId: this.traceId,
            spanId: this.spanId,
            ...this.parentSpanId !== void 0 && { parentSpanId: this.parentSpanId },
            ...this.traceState !== void 0 && { traceState: this.traceState },
            name: this.name,
            kind: this.kind,
            start: this.#start,
            end: (this.options.now ?? Date.now)(),
            attributes,
            ...this.#error !== void 0 && { error: redact(this.#error) }
          });
        } catch {
        }
      }
    };
    __name(nanos, "nanos");
    __name(encodeSpanLine, "encodeSpanLine");
    TRACEPARENT = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
    TRACESTATE = /^[\x20-\x7e]{1,512}$/;
    __name(traceContextOf, "traceContextOf");
    __name(parseTraceContext, "parseTraceContext");
    __name(traceContextFields, "traceContextFields");
  }
});

// src/shared/yaml-preserve.ts
function wholeText(doc) {
  return doc.toString(OPTIONS);
}
function preservingText(original, edited) {
  const before = (0, import_yaml.parseDocument)(original, { keepSourceTokens: false });
  if (before.errors.length > 0 || before.contents === null || edited.contents === null) {
    return wholeText(edited);
  }
  try {
    const splices = [];
    diff(original, before.contents, edited.contents, splices);
    const text3 = apply(original, splices);
    const check = (0, import_yaml.parseDocument)(text3);
    if (check.errors.length === 0 && JSON.stringify(check.toJSON()) === JSON.stringify(edited.toJSON())) {
      return text3;
    }
  } catch (error) {
    if (!(error instanceof Unsupported)) {
      throw error;
    }
  }
  return wholeText(edited);
}
function renameKeyInText(original, path10, from, to) {
  const doc = (0, import_yaml.parseDocument)(original);
  const map2 = path10.length === 0 ? doc.contents : doc.getIn(path10, true);
  if (!(0, import_yaml.isMap)(map2)) {
    return void 0;
  }
  const pair = map2.items.find((item) => keyOf(item) === from);
  const range = (0, import_yaml.isNode)(pair?.key) ? pair.key.range : void 0;
  if (range === void 0 || range === null) {
    return void 0;
  }
  return `${original.slice(0, range[0])}${render(doc, to, "flow")}${original.slice(range[1])}`;
}
function apply(original, splices) {
  let text3 = original;
  for (const splice of [...splices].sort((a, b) => b.start - a.start || b.end - a.end)) {
    text3 = `${text3.slice(0, splice.start)}${splice.text}${text3.slice(splice.end)}`;
  }
  return text3;
}
function keyOf(pair) {
  const key = pair.key;
  return String((0, import_yaml.isScalar)(key) ? key.value : key);
}
function rangeOf(node) {
  const range = node.range;
  if (range === void 0 || range === null) {
    throw new Unsupported("a node without its place in the text");
  }
  return range;
}
function lineStart(text3, at) {
  return text3.lastIndexOf("\n", at - 1) + 1;
}
function nextLine(text3, at) {
  if (at > 0 && text3[at - 1] === "\n") {
    return at;
  }
  const end = text3.indexOf("\n", at);
  return end === -1 ? text3.length : end + 1;
}
function column(text3, at) {
  return at - lineStart(text3, at);
}
function render(_doc, value, style) {
  const out2 = new import_yaml.Document(null);
  const node = (0, import_yaml.isNode)(value) ? value : out2.createNode(value);
  if (style === "flow" && (0, import_yaml.isCollection)(node)) {
    node.flow = true;
  }
  out2.contents = node;
  return out2.toString(OPTIONS).replace(/\n$/, "");
}
function indented(text3, indent) {
  const pad = " ".repeat(indent);
  return text3.split("\n").map((line) => line === "" ? line : `${pad}${line}`).join("\n");
}
function sameScalar(a, b) {
  return a.value === b.value;
}
function asNode(value) {
  return (0, import_yaml.isNode)(value) ? value : new import_yaml.Document().createNode(value);
}
function diff(text3, before, edited, splices) {
  if (!(0, import_yaml.isNode)(before)) {
    throw new Unsupported("not a node");
  }
  const after = asNode(edited);
  if ((0, import_yaml.isScalar)(before) && (0, import_yaml.isScalar)(after)) {
    if (!sameScalar(before, after)) {
      const [start, end] = rangeOf(before);
      if (before.type === "BLOCK_FOLDED" || before.type === "BLOCK_LITERAL") {
        throw new Unsupported("a block scalar changed");
      }
      const value = render(new import_yaml.Document(), after.value, "flow");
      const gap = start === end && text3[start - 1] === ":" ? " " : "";
      splices.push({ start, end, text: `${gap}${value}` });
    }
    return;
  }
  if ((0, import_yaml.isMap)(before) && (0, import_yaml.isMap)(after)) {
    diffMap(text3, before, after, splices);
    return;
  }
  if ((0, import_yaml.isSeq)(before) && (0, import_yaml.isSeq)(after)) {
    diffSeq(text3, before, after, splices);
    return;
  }
  replace(text3, before, after, splices);
}
function replace(text3, before, after, splices) {
  const [start, end] = rangeOf(before);
  const flow = !(0, import_yaml.isCollection)(before) || before.flow === true;
  if ((0, import_yaml.isCollection)(after) && !flow) {
    const body = indented(render(new import_yaml.Document(), after, "block"), column(text3, start)).trimStart();
    splices.push({ start, end, text: `${body}
` });
    return;
  }
  if ((0, import_yaml.isCollection)(after) && (0, import_yaml.isScalar)(before) && after.flow !== true && after.items.length > 0) {
    const key = lineStart(text3, start);
    const indent = (text3.slice(key).match(/^ */)?.[0].length ?? 0) + 2;
    const body = indented(render(new import_yaml.Document(), after, "block"), indent);
    splices.push({ start, end, text: `
${body}` });
    if (text3[start - 1] === " ") {
      splices[splices.length - 1] = { start: start - 1, end, text: `
${body}` };
    }
    return;
  }
  splices.push({ start, end, text: render(new import_yaml.Document(), after, "flow") });
}
function diffMap(text3, before, after, splices) {
  const old = new Map(before.items.map((pair) => [keyOf(pair), pair]));
  const now = new Map(after.items.map((pair) => [keyOf(pair), pair]));
  if (after.items.length === 0 && before.items.length > 0) {
    replace(text3, before, after, splices);
    return;
  }
  for (const [key, pair] of old) {
    const kept = now.get(key);
    if (kept === void 0) {
      splices.push(removePair(text3, before, pair));
      continue;
    }
    if ((0, import_yaml.isNode)(pair.value)) {
      diff(text3, pair.value, kept.value, splices);
    } else if (kept.value !== null && kept.value !== void 0) {
      throw new Unsupported("a value where there was none");
    }
  }
  const added = after.items.filter((pair) => !old.has(keyOf(pair)));
  if (added.length === 0) {
    return;
  }
  if (before.items.length === 0) {
    replace(text3, before, after, splices);
    return;
  }
  const doc = new import_yaml.Document();
  if (before.flow === true) {
    const [, end] = rangeOf(before);
    const close = text3.lastIndexOf("}", end - 1);
    if (close === -1) {
      throw new Unsupported("a flow map without its brace");
    }
    const inner = added.map((pair) => {
      const map3 = doc.createNode({});
      map3.items.push(pair);
      map3.flow = true;
      return render(doc, map3, "flow").replace(/^\{\s*/, "").replace(/\s*\}$/, "");
    });
    const padded = /\s$/.test(text3.slice(0, close)) && text3[close - 1] !== "{";
    const head = text3.slice(0, close).trimEnd();
    const start = head.length;
    splices.push({
      start,
      end: close,
      text: `${head.endsWith("{") ? "" : ","} ${inner.join(", ")}${padded ? " " : ""}`
    });
    return;
  }
  const first = before.items[0];
  const last = before.items[before.items.length - 1];
  if (first === void 0 || last === void 0 || !(0, import_yaml.isNode)(first.key)) {
    throw new Unsupported("a map without keys in place");
  }
  const indent = column(text3, rangeOf(first.key)[0]);
  const lastEnd = (0, import_yaml.isNode)(last.value) ? rangeOf(last.value)[1] : rangeOf(last.key)[1];
  const at = nextLine(text3, lastEnd);
  const map2 = doc.createNode({});
  for (const pair of added) {
    map2.items.push(pair);
  }
  const body = indented(render(doc, map2, "block"), indent);
  splices.push({
    start: at,
    end: at,
    text: `${at === text3.length && !text3.endsWith("\n") ? "\n" : ""}${body}
`
  });
}
function removePair(text3, map2, pair) {
  if (!(0, import_yaml.isNode)(pair.key)) {
    throw new Unsupported("a key that is no node");
  }
  const start = rangeOf(pair.key)[0];
  const end = (0, import_yaml.isNode)(pair.value) ? rangeOf(pair.value)[1] : rangeOf(pair.key)[1];
  if (map2.flow === true) {
    const after = /^\s*,\s*/.exec(text3.slice(end));
    if (after !== null) {
      return { start, end: end + after[0].length, text: "" };
    }
    const before = /,\s*$/.exec(text3.slice(0, start));
    return { start: before === null ? start : start - before[0].length, end, text: "" };
  }
  return { start: lineStart(text3, start), end: nextLine(text3, end), text: "" };
}
function diffSeq(text3, before, after, splices) {
  const common = Math.min(before.items.length, after.items.length);
  if (after.items.length < before.items.length || before.items.length === 0) {
    replace(text3, before, after, splices);
    return;
  }
  for (let i = 0; i < common; i++) {
    diff(text3, before.items[i], after.items[i], splices);
  }
  const added = after.items.slice(common);
  if (added.length === 0) {
    return;
  }
  const doc = new import_yaml.Document();
  if (before.flow === true) {
    const [, end2] = rangeOf(before);
    const close = text3.lastIndexOf("]", end2 - 1);
    if (close === -1) {
      throw new Unsupported("a flow list without its bracket");
    }
    const head = text3.slice(0, close).trimEnd();
    const padded = close > head.length;
    splices.push({
      start: head.length,
      end: close,
      text: `, ${added.map((item) => render(doc, item, "flow")).join(", ")}${padded ? " " : ""}`
    });
    return;
  }
  const [start, end] = rangeOf(before);
  const indent = column(text3, start);
  const at = nextLine(text3, end);
  const list3 = doc.createNode([]);
  for (const item of added) {
    list3.items.push(item);
  }
  const body = indented(render(doc, list3, "block"), indent);
  splices.push({
    start: at,
    end: at,
    text: `${at === text3.length && !text3.endsWith("\n") ? "\n" : ""}${body}
`
  });
}
var import_yaml, OPTIONS, Unsupported;
var init_yaml_preserve = __esm({
  "src/shared/yaml-preserve.ts"() {
    "use strict";
    import_yaml = __toESM(require_dist(), 1);
    OPTIONS = { lineWidth: 0, flowCollectionPadding: false };
    __name(wholeText, "wholeText");
    Unsupported = class extends Error {
      static {
        __name(this, "Unsupported");
      }
    };
    __name(preservingText, "preservingText");
    __name(renameKeyInText, "renameKeyInText");
    __name(apply, "apply");
    __name(keyOf, "keyOf");
    __name(rangeOf, "rangeOf");
    __name(lineStart, "lineStart");
    __name(nextLine, "nextLine");
    __name(column, "column");
    __name(render, "render");
    __name(indented, "indented");
    __name(sameScalar, "sameScalar");
    __name(asNode, "asNode");
    __name(diff, "diff");
    __name(replace, "replace");
    __name(diffMap, "diffMap");
    __name(removePair, "removePair");
    __name(diffSeq, "diffSeq");
  }
});

// src/shared/envoy.ts
import path from "node:path";
function envoyPaths(home, env = process.env) {
  const base = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "teleclaude");
  return { file: path.join(base, "envoy.yaml"), dir: path.join(base, "envoy") };
}
function accountFiles(paths, account) {
  const dir = path.join(paths.dir, account);
  return {
    dir,
    apiHash: path.join(dir, "api-hash"),
    database: path.join(dir, "session.sqlite"),
    audit: path.join(dir, "audit.jsonl")
  };
}
function envoyRuntimePaths(runtimeDir2) {
  return {
    socket: path.join(runtimeDir2, "envoy.sock"),
    lock: path.join(runtimeDir2, "envoy.lock"),
    log: path.join(runtimeDir2, "envoy.log")
  };
}
function parseEnvoyFile(text3, file) {
  let raw;
  try {
    raw = (0, import_yaml2.parse)(text3);
  } catch (error) {
    throw new EnvoyError(`${file}: not valid YAML: ${error.message}`);
  }
  const fail = /* @__PURE__ */ __name((message) => {
    throw new EnvoyError(`${file}: ${message}`);
  }, "fail");
  const result = { accounts: /* @__PURE__ */ new Map(), warnings: [] };
  if (raw === null || raw === void 0) {
    return result;
  }
  const top = mapping(raw, "the file", fail);
  for (const key of Object.keys(top)) {
    if (key !== "accounts") {
      result.warnings.push(`${file}: unknown key ${key}, ignored`);
    }
  }
  if (top.accounts === void 0 || top.accounts === null) {
    return result;
  }
  const servedBy = /* @__PURE__ */ new Map();
  for (const [name, value] of Object.entries(mapping(top.accounts, "accounts", fail))) {
    const where = `accounts.${name}`;
    if (!ACCOUNT_NAME.test(name)) {
      fail(`${where}: "${name}" is not an account name (letters, digits, _ and -, at most 64)`);
    }
    const entry = mapping(value, where, fail);
    for (const key of Object.keys(entry)) {
      if (!["api-id", "bots"].includes(key)) {
        result.warnings.push(`${file}: unknown key ${where}.${key}, ignored`);
      }
    }
    const apiId = entry["api-id"];
    if (!isApiId(apiId)) {
      fail(`${where}.api-id must be the api_id from my.telegram.org (a positive number)`);
    }
    const bots = [];
    const list3 = entry.bots ?? [];
    if (!Array.isArray(list3)) {
      fail(`${where}.bots must be a list of bot names`);
    }
    for (const bot of list3) {
      if (typeof bot !== "string" || !BOT_NAME.test(bot)) {
        fail(`${where}.bots: ${JSON.stringify(bot)} is not a bot's name`);
      }
      const other = servedBy.get(bot);
      if (other !== void 0) {
        fail(`${where}.bots: ${String(bot)} is served by account ${other} already`);
      }
      servedBy.set(bot, name);
      if (!bots.includes(bot)) {
        bots.push(bot);
      }
    }
    result.accounts.set(name, { name, apiId, bots });
  }
  return result;
}
function addAccountToEnvoyFile(text3, file, addition) {
  const { account, bot, apiId } = addition;
  if (!ACCOUNT_NAME.test(account)) {
    throw new EnvoyError(`"${account}" is not an account name (letters, digits, _ and -)`);
  }
  if (!BOT_NAME.test(bot)) {
    throw new EnvoyError(`${JSON.stringify(bot)} is not a bot's name`);
  }
  if (apiId !== void 0 && !isApiId(apiId)) {
    throw new EnvoyError("the api_id must be a positive number");
  }
  const current = parseEnvoyFile(text3, file);
  const held = current.accounts.get(account);
  for (const other of current.accounts.values()) {
    if (other.name !== account && other.bots.includes(bot)) {
      throw new EnvoyError(
        `${bot} is served by account ${other.name} already (${file}): one account per bot`
      );
    }
  }
  if (held !== void 0 && apiId !== void 0 && held.apiId !== apiId) {
    throw new EnvoyError(
      `account ${account} is in ${file} with another api_id (${held.apiId}): choose another name, or edit the file`
    );
  }
  if (held === void 0 && apiId === void 0) {
    throw new EnvoyError(`there is no account ${account} in ${file}, and no api_id to add it with`);
  }
  if (held?.bots.includes(bot) === true) {
    return { text: text3, created: false, changed: false };
  }
  const doc = (0, import_yaml2.parseDocument)(text3);
  if (doc.errors.length > 0) {
    throw new EnvoyError(`${file}: not valid YAML`);
  }
  if (!(0, import_yaml2.isMap)(doc.contents)) {
    doc.contents = new import_yaml2.YAMLMap();
  }
  if (!(0, import_yaml2.isMap)(doc.getIn(["accounts"], true))) {
    doc.setIn(["accounts"], new import_yaml2.YAMLMap());
  }
  const list3 = /* @__PURE__ */ __name(() => {
    const bots = new import_yaml2.YAMLSeq();
    bots.flow = true;
    bots.add(bot);
    return bots;
  }, "list");
  if (held === void 0) {
    const entry = new import_yaml2.YAMLMap();
    entry.set("api-id", apiId);
    entry.set("bots", list3());
    doc.setIn(["accounts", account], entry);
  } else {
    const bots = doc.getIn(["accounts", account, "bots"], true);
    if ((0, import_yaml2.isSeq)(bots)) {
      bots.add(bot);
    } else {
      doc.setIn(["accounts", account, "bots"], list3());
    }
  }
  const written = preservingText(text3, doc);
  const check = parseEnvoyFile(written, file).accounts.get(account);
  if (check === void 0 || !check.bots.includes(bot)) {
    throw new EnvoyError(`${file}: the edit didn't take`);
  }
  return { text: written, created: held === void 0, changed: true };
}
function renameAccountInEnvoyFile(text3, file, from, to) {
  if (!ACCOUNT_NAME.test(to)) {
    throw new EnvoyError(`"${to}" is not an account name (letters, digits, _ and -)`);
  }
  const current = parseEnvoyFile(text3, file);
  if (!current.accounts.has(from)) {
    throw new EnvoyError(`there is no account ${from} in ${file}`);
  }
  if (current.accounts.has(to)) {
    throw new EnvoyError(`account ${to} is in ${file} already`);
  }
  const written = renameKeyInText(text3, ["accounts"], from, to);
  if (written === void 0) {
    throw new EnvoyError(`there is no account ${from} in ${file}`);
  }
  const check = parseEnvoyFile(written, file).accounts;
  if (check.has(from) || !check.has(to)) {
    throw new EnvoyError(`${file}: the edit didn't take`);
  }
  return written;
}
function removeAccountFromEnvoyFile(text3, file, account) {
  const current = parseEnvoyFile(text3, file);
  if (!current.accounts.has(account)) {
    return text3;
  }
  const doc = (0, import_yaml2.parseDocument)(text3);
  doc.deleteIn(["accounts", account]);
  const written = preservingText(text3, doc);
  if (parseEnvoyFile(written, file).accounts.has(account)) {
    throw new EnvoyError(`${file}: the edit didn't take`);
  }
  return written;
}
function mergeAccountInEnvoyFile(text3, file, from, into) {
  const current = parseEnvoyFile(text3, file);
  const merged = current.accounts.get(from);
  if (merged === void 0) {
    return text3;
  }
  if (!current.accounts.has(into)) {
    throw new EnvoyError(`there is no account ${into} in ${file}`);
  }
  let written = removeAccountFromEnvoyFile(text3, file, from);
  for (const bot of merged.bots) {
    written = addAccountToEnvoyFile(written, file, { account: into, bot }).text;
  }
  return written;
}
function renamesFile(paths) {
  return path.join(paths.dir, "renames.json");
}
function parseRenames(text3) {
  let raw;
  try {
    raw = JSON.parse(text3);
  } catch {
    return [];
  }
  const list3 = raw?.renames;
  if (!Array.isArray(list3)) {
    return [];
  }
  return list3.flatMap((item) => {
    if (typeof item !== "object" || item === null) {
      return [];
    }
    const record = item;
    return isAccount(record.from) && isAccount(record.to) && typeof record.merged === "boolean" && Array.isArray(record.bots) && record.bots.every((bot) => typeof bot === "string" && BOT_NAME.test(bot)) ? [{ from: record.from, to: record.to, merged: record.merged, bots: record.bots }] : [];
  });
}
function formatRenames(records) {
  return `${JSON.stringify({ renames: records }, null, 2)}
`;
}
function accountNameOf(username) {
  const name = username?.toLowerCase();
  return name !== void 0 && ACCOUNT_NAME.test(name) ? name : void 0;
}
function mapping(value, where, fail) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return fail(`${where} must be a mapping`);
  }
  return value;
}
function isAccountState(value) {
  return ACCOUNT_STATES.includes(value);
}
function envoyLinkKey(account) {
  return `envoy:${account}`;
}
function parseEnvoyRequest(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return void 0;
  }
  const raw = value;
  const request = parseRequestKind(raw);
  return request === void 0 ? void 0 : { ...request, ...traceContextFields(raw) };
}
function isLogin(value) {
  return typeof value === "string" && LOGIN_ID.test(value);
}
function isAccount(value) {
  return typeof value === "string" && ACCOUNT_NAME.test(value);
}
function parseRequestKind(raw) {
  const id = raw.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) {
    return void 0;
  }
  switch (raw.type) {
    case "version":
    case "status":
    case "stop":
      return { id, type: raw.type };
    case "login-start":
      return isLogin(raw.login) && isAccount(raw.account) && LOGIN_METHODS.includes(raw.method) ? {
        id,
        type: "login-start",
        login: raw.login,
        account: raw.account,
        method: raw.method
      } : void 0;
    case "login-next":
    case "login-cancel":
      return isLogin(raw.login) ? { id, type: raw.type, login: raw.login } : void 0;
    case "login-answer":
      return isLogin(raw.login) && typeof raw.answer === "string" && LOGIN_ANSWER.test(raw.answer) ? { id, type: "login-answer", login: raw.login, answer: raw.answer } : void 0;
    case "logout":
      return isAccount(raw.account) ? { id, type: "logout", account: raw.account } : void 0;
    case "account-add":
      return isAccount(raw.account) && typeof raw.bot === "string" && BOT_NAME.test(raw.bot) && (raw.apiId === void 0 || isApiId(raw.apiId)) ? {
        id,
        type: "account-add",
        account: raw.account,
        bot: raw.bot,
        ...raw.apiId !== void 0 && { apiId: raw.apiId }
      } : void 0;
    case "account-remove":
      return isAccount(raw.account) && typeof raw.bot === "string" && BOT_NAME.test(raw.bot) ? { id, type: "account-remove", account: raw.account, bot: raw.bot } : void 0;
    default:
      return void 0;
  }
}
function isApiId(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function unknownEnvoyRequestOf(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return void 0;
  }
  const { id, type } = value;
  return typeof id === "number" && Number.isSafeInteger(id) && typeof type === "string" && !REQUEST_TYPES.includes(type) ? { id, type: type.slice(0, 40) } : void 0;
}
function isLoginStep(value) {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const raw = value;
  switch (raw.kind) {
    case "qr":
      return typeof raw.url === "string" && typeof raw.expires === "number";
    case "ask":
      return LOGIN_ASKS.includes(raw.ask) && (raw.hint === void 0 || typeof raw.hint === "string") && (raw.retry === void 0 || typeof raw.retry === "boolean");
    case "done":
      return typeof raw.userId === "number" && (raw.account === void 0 || isAccount(raw.account)) && (raw.merged === void 0 || typeof raw.merged === "boolean") && (raw.kept === void 0 || raw.kept === "no-username" || raw.kept === "taken");
    case "failed":
      return typeof raw.error === "string";
    default:
      return false;
  }
}
function isLinkInfo(value) {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const raw = value;
  return typeof raw.bot === "string" && ["linked", "waiting", "refused"].includes(raw.state) && (raw.reason === void 0 || typeof raw.reason === "string");
}
function isAccountInfo(value) {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const raw = value;
  return typeof raw.name === "string" && typeof raw.apiId === "number" && Array.isArray(raw.bots) && raw.bots.every((bot) => typeof bot === "string") && isAccountState(raw.state) && (raw.until === void 0 || typeof raw.until === "number") && (raw.userId === void 0 || typeof raw.userId === "number") && (raw.username === void 0 || typeof raw.username === "string") && (raw.problem === void 0 || typeof raw.problem === "string") && Array.isArray(raw.links) && raw.links.every(isLinkInfo);
}
function parseEnvoyReply(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return void 0;
  }
  const raw = value;
  const id = raw.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) {
    return void 0;
  }
  if (raw.ok === false) {
    return typeof raw.error === "string" ? { id, ok: false, error: raw.error } : void 0;
  }
  if (raw.ok !== true) {
    return void 0;
  }
  switch (raw.type) {
    case "version":
      return typeof raw.version === "string" ? { id, ok: true, type: "version", version: raw.version } : void 0;
    case "status":
      return typeof raw.version === "string" && (raw.library === void 0 || typeof raw.library === "string") && Array.isArray(raw.accounts) && raw.accounts.every(isAccountInfo) && Array.isArray(raw.warnings) && raw.warnings.every((each) => typeof each === "string") ? {
        id,
        ok: true,
        type: "status",
        version: raw.version,
        ...raw.library !== void 0 && { library: raw.library },
        accounts: raw.accounts,
        warnings: raw.warnings
      } : void 0;
    case "stop":
      return { id, ok: true, type: "stop" };
    case "login-step":
      return isLogin(raw.login) && isLoginStep(raw.step) ? { id, ok: true, type: "login-step", login: raw.login, step: raw.step } : void 0;
    case "login-answered":
    case "login-cancelled":
      return isLogin(raw.login) ? { id, ok: true, type: raw.type, login: raw.login } : void 0;
    case "logged-out":
    case "account-removed":
      return isAccount(raw.account) ? { id, ok: true, type: raw.type, account: raw.account } : void 0;
    case "account-added":
      return isAccount(raw.account) && typeof raw.created === "boolean" && isLinkInfo(raw.link) ? {
        id,
        ok: true,
        type: "account-added",
        account: raw.account,
        created: raw.created,
        link: raw.link
      } : void 0;
    default:
      return void 0;
  }
}
function envoyLine(message) {
  return encode(message);
}
function orderPeerActions(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > PEER_ACTIONS.length) {
    return void 0;
  }
  if (!value.every((each) => PEER_ACTIONS.includes(each))) {
    return void 0;
  }
  const asked = new Set(value);
  if (asked.size !== value.length || asked.has("block") && asked.has("unblock")) {
    return void 0;
  }
  return PEER_ACTIONS.filter((each) => asked.has(each));
}
function isUserId(value) {
  return Number.isSafeInteger(value) && value > 0;
}
function parseEnvoyLinkEvent(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return void 0;
  }
  const raw = value;
  switch (raw.type) {
    case "envoy-login":
      return isAccount(raw.account) && isLogin(raw.login) && LOGIN_METHODS.includes(raw.method) ? {
        type: "envoy-login",
        account: raw.account,
        login: raw.login,
        method: raw.method
      } : void 0;
    case "envoy-login-answer":
      return isLogin(raw.login) && typeof raw.answer === "string" && LOGIN_ANSWER.test(raw.answer) ? { type: "envoy-login-answer", login: raw.login, answer: raw.answer } : void 0;
    case "envoy-login-cancel":
      return isLogin(raw.login) ? { type: "envoy-login-cancel", login: raw.login } : void 0;
    case "envoy-logout":
      return isAccount(raw.account) ? { type: "envoy-logout", account: raw.account } : void 0;
    case "envoy-history":
      return isAccount(raw.account) && isLogin(raw.run) && Array.isArray(raw.chats) && raw.chats.length > 0 && raw.chats.every(isUserId) && (raw.since === void 0 || Number.isSafeInteger(raw.since)) ? {
        type: "envoy-history",
        account: raw.account,
        run: raw.run,
        chats: raw.chats,
        ...raw.since !== void 0 && { since: raw.since }
      } : void 0;
    case "envoy-history-cancel":
      return isLogin(raw.run) ? { type: "envoy-history-cancel", run: raw.run } : void 0;
    case "envoy-media":
      return isAccount(raw.account) && isLogin(raw.request) && isUserId(raw.chatId) && Number.isSafeInteger(raw.messageId) && typeof raw.file === "string" && raw.file.startsWith("/") && !raw.file.split("/").includes("..") ? {
        type: "envoy-media",
        account: raw.account,
        request: raw.request,
        chatId: raw.chatId,
        messageId: raw.messageId,
        file: raw.file
      } : void 0;
    case "envoy-peer-action": {
      const actions = orderPeerActions(raw.actions);
      const by = raw.by;
      return isAccount(raw.account) && isLogin(raw.request) && isUserId(raw.chatId) && actions !== void 0 && (raw.revoke === void 0 || typeof raw.revoke === "boolean") && (raw.messageId === void 0 || typeof raw.messageId === "number" && Number.isSafeInteger(raw.messageId) && raw.messageId > 0) && (raw.username === void 0 || typeof raw.username === "string" && USERNAME.test(raw.username)) && typeof by === "object" && by !== null && typeof by.press === "string" && PRESS_ID.test(by.press) && isUserId(by.userId) ? {
        type: "envoy-peer-action",
        account: raw.account,
        request: raw.request,
        chatId: raw.chatId,
        actions,
        ...raw.revoke === true && { revoke: true },
        ...raw.messageId !== void 0 && { messageId: raw.messageId },
        ...raw.username !== void 0 && { username: raw.username },
        by: { press: by.press, userId: by.userId }
      } : void 0;
    }
    default:
      return void 0;
  }
}
var import_yaml2, ACCOUNT_NAME, BOT_NAME, EnvoyError, ACCOUNT_STATES, LOGIN_METHODS, LOGIN_ASKS, LOGIN_ID, API_HASH, LOGIN_ANSWER, REQUEST_TYPES, PEER_ACTIONS, USERNAME, PRESS_ID, ENVOY_MEDIA_KINDS;
var init_envoy = __esm({
  "src/shared/envoy.ts"() {
    "use strict";
    import_yaml2 = __toESM(require_dist(), 1);
    init_ndjson();
    init_traces();
    init_yaml_preserve();
    ACCOUNT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
    BOT_NAME = /^(test:)?[A-Za-z0-9_]{1,64}$/;
    EnvoyError = class extends Error {
      static {
        __name(this, "EnvoyError");
      }
      name = "EnvoyError";
    };
    __name(envoyPaths, "envoyPaths");
    __name(accountFiles, "accountFiles");
    __name(envoyRuntimePaths, "envoyRuntimePaths");
    __name(parseEnvoyFile, "parseEnvoyFile");
    __name(addAccountToEnvoyFile, "addAccountToEnvoyFile");
    __name(renameAccountInEnvoyFile, "renameAccountInEnvoyFile");
    __name(removeAccountFromEnvoyFile, "removeAccountFromEnvoyFile");
    __name(mergeAccountInEnvoyFile, "mergeAccountInEnvoyFile");
    __name(renamesFile, "renamesFile");
    __name(parseRenames, "parseRenames");
    __name(formatRenames, "formatRenames");
    __name(accountNameOf, "accountNameOf");
    __name(mapping, "mapping");
    ACCOUNT_STATES = [
      "logged-out",
      "logged-in",
      "revoked",
      "deactivated",
      "frozen",
      "flood-wait",
      "unavailable"
    ];
    __name(isAccountState, "isAccountState");
    __name(envoyLinkKey, "envoyLinkKey");
    LOGIN_METHODS = ["qr", "phone"];
    LOGIN_ASKS = ["api-hash", "phone", "code", "password"];
    LOGIN_ID = /^[A-Za-z0-9_-]{1,64}$/;
    API_HASH = /^[0-9a-fA-F]{32}$/;
    LOGIN_ANSWER = /^[\x20-\x7e]{1,256}$/;
    REQUEST_TYPES = [
      "version",
      "status",
      "stop",
      "login-start",
      "login-next",
      "login-answer",
      "login-cancel",
      "logout",
      "account-add",
      "account-remove"
    ];
    __name(parseEnvoyRequest, "parseEnvoyRequest");
    __name(isLogin, "isLogin");
    __name(isAccount, "isAccount");
    __name(parseRequestKind, "parseRequestKind");
    __name(isApiId, "isApiId");
    __name(unknownEnvoyRequestOf, "unknownEnvoyRequestOf");
    __name(isLoginStep, "isLoginStep");
    __name(isLinkInfo, "isLinkInfo");
    __name(isAccountInfo, "isAccountInfo");
    __name(parseEnvoyReply, "parseEnvoyReply");
    __name(envoyLine, "envoyLine");
    PEER_ACTIONS = ["report-spam", "block", "delete-history", "unblock"];
    USERNAME = /^[A-Za-z0-9_]{4,32}$/;
    PRESS_ID = /^[A-Za-z0-9_-]{1,128}$/;
    __name(orderPeerActions, "orderPeerActions");
    ENVOY_MEDIA_KINDS = [
      "photo",
      "document",
      "video",
      "audio",
      "voice",
      "video_note",
      "animation",
      "sticker"
    ];
    __name(isUserId, "isUserId");
    __name(parseEnvoyLinkEvent, "parseEnvoyLinkEvent");
  }
});

// src/shared/code-commands.ts
import { constants as bufferConstants } from "node:buffer";
function checkEnvNames(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ENV_NAMES || !value.every((name) => typeof name === "string" && ENV_NAME.test(name))) {
    return `must be a list of 1-${MAX_ENV_NAMES} environment variable names (letters, digits and _, not starting with a digit)`;
  }
  const refused = value.filter(
    (name) => name === "NODE_OPTIONS" || name.startsWith("TELECLAUDE_")
  );
  if (refused.length > 0) {
    return `can't pass ${refused.join(", ")}: NODE_OPTIONS loads code, and TELECLAUDE_* are the run's own`;
  }
  if (new Set(value).size !== value.length) {
    return "names a variable twice";
  }
  return void 0;
}
function parseTimeout(value) {
  if (typeof value !== "string") {
    return void 0;
  }
  const match = /^\s*(\d{1,5})\s*(s|m)\s*$/.exec(value);
  if (match === null) {
    return void 0;
  }
  const ms = Number(match[1]) * (match[2] === "s" ? 1e3 : 6e4);
  return ms >= 1e3 && ms <= MAX_CODE_TIMEOUT_MS ? ms : void 0;
}
var ENV_NAME, MAX_ENV_NAMES, DIALOG_MODES, DEFAULT_CODE_RATE, DEFAULT_CODE_TIMEOUT_MS, MAX_CODE_TIMEOUT_MS, OWNER_NOTICE_WINDOW_MS, MAX_JSON_BODY, PUSH_ANSWER_TTL_MS, MAX_PUSH_DATA, MAX_DIALOG_STATE, WIRE_CALLS;
var init_code_commands = __esm({
  "src/shared/code-commands.ts"() {
    "use strict";
    ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
    MAX_ENV_NAMES = 32;
    __name(checkEnvNames, "checkEnvNames");
    DIALOG_MODES = ["restart", "concurrent"];
    DEFAULT_CODE_RATE = { count: 10, windowMs: 6e4 };
    DEFAULT_CODE_TIMEOUT_MS = 6e4;
    MAX_CODE_TIMEOUT_MS = 10 * 6e4;
    OWNER_NOTICE_WINDOW_MS = 60 * 60 * 1e3;
    MAX_JSON_BODY = bufferConstants.MAX_STRING_LENGTH - 1024 * 1024;
    PUSH_ANSWER_TTL_MS = 10 * 6e4;
    MAX_PUSH_DATA = 32 * 1024;
    MAX_DIALOG_STATE = 16 * 1024;
    WIRE_CALLS = [
      "send",
      "edit",
      "react",
      "media",
      "delete",
      "push",
      "history",
      "stickers",
      "chatAction",
      "log",
      "inline",
      "pick",
      "dialog",
      "restart",
      "reloadConfig",
      "timer",
      "jobs",
      "answer",
      "appPush",
      "relay"
    ];
    __name(parseTimeout, "parseTimeout");
  }
});

// src/shared/identity.ts
function cleanSessionName(raw) {
  if (/[\p{Cc}\u2028\u2029]/u.test(raw.replace(/[ \t]/g, ""))) {
    throw new Error("a session name is one line without control characters");
  }
  const name = raw.replace(TOPIC_MARKS, "").replace(/\s+/g, " ").trim();
  if (name === "" || name.length > MAX_IDENTITY_NAME) {
    throw new Error(`a session name is 1 to ${MAX_IDENTITY_NAME} characters`);
  }
  return name;
}
var MAX_IDENTITY_NAME, TOPIC_MARKS;
var init_identity = __esm({
  "src/shared/identity.ts"() {
    "use strict";
    MAX_IDENTITY_NAME = 64;
    TOPIC_MARKS = /(?:\s*(?:🟢|⏳|🔴))+\s*$/u;
    __name(cleanSessionName, "cleanSessionName");
  }
});

// src/shared/roles.ts
var GENERIC_ROLE, FRONT_DESK_ROLE, ROLE_NAME, ROLE_DISPATCHES, ROLE_OFFLINES, PICK_DEADLINE_MS, ROLE_RESPONSES, FRONT_DESK_DEFINITION, DEFAULT_ROLES;
var init_roles = __esm({
  "src/shared/roles.ts"() {
    "use strict";
    GENERIC_ROLE = "generic";
    FRONT_DESK_ROLE = "front-desk";
    ROLE_NAME = /^[a-z][a-z0-9-]{0,31}$/;
    ROLE_DISPATCHES = [
      "one-active",
      "all",
      "first-available",
      "round-robin",
      "pick"
    ];
    ROLE_OFFLINES = ["hold", "front-desk"];
    PICK_DEADLINE_MS = 1e4;
    ROLE_RESPONSES = ["each", "collect", "one"];
    FRONT_DESK_DEFINITION = { dispatch: "one-active" };
    DEFAULT_ROLES = {
      default: GENERIC_ROLE,
      defined: /* @__PURE__ */ new Map([[FRONT_DESK_ROLE, FRONT_DESK_DEFINITION]])
    };
  }
});

// src/shared/unknown-keys.ts
function collectUnknownKeys(parse5) {
  const outer = sink;
  const outerScoped = scopedSink;
  const warnings = [];
  const scoped = /* @__PURE__ */ new Map();
  sink = warnings;
  scopedSink = scoped;
  try {
    return { value: parse5(), warnings, scoped };
  } finally {
    sink = outer;
    scopedSink = outerScoped;
  }
}
function setWarningScope(name) {
  const outer = scope;
  scope = name;
  return outer;
}
function note(message) {
  if (sink === void 0) {
    return;
  }
  sink.push(message);
  if (scope !== void 0 && scopedSink !== void 0) {
    const list3 = scopedSink.get(scope) ?? [];
    list3.push(message);
    scopedSink.set(scope, list3);
  }
}
function noteWarning(message) {
  note(message);
}
function checkUnknownKeys(map2, known2, where, fail) {
  for (const key of Object.keys(map2)) {
    if (known2.includes(key)) {
      continue;
    }
    const near = closest(key, known2);
    if (sink === void 0) {
      throw fail(
        `${where}: unknown key "${key}"${near === void 0 ? "" : ` (did you mean "${near}"?)`} (expected: ${known2.join(", ")})`
      );
    }
    delete map2[key];
    note(
      `${where}: ignored unknown key "${key}"${near === void 0 ? " (written for a newer teleclaude?)" : ` (did you mean "${near}"?)`}`
    );
  }
}
function closest(key, known2) {
  const limit = key.length <= 4 ? 1 : 2;
  let best;
  let bestDistance = limit + 1;
  for (const candidate of known2) {
    const distance = editDistance(key.toLowerCase(), candidate.toLowerCase());
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}
function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}
var sink, scopedSink, scope;
var init_unknown_keys = __esm({
  "src/shared/unknown-keys.ts"() {
    "use strict";
    __name(collectUnknownKeys, "collectUnknownKeys");
    __name(setWarningScope, "setWarningScope");
    __name(note, "note");
    __name(noteWarning, "noteWarning");
    __name(checkUnknownKeys, "checkUnknownKeys");
    __name(closest, "closest");
    __name(editDistance, "editDistance");
  }
});

// src/shared/routes.ts
function parseRouteSession(value, where) {
  if (value === void 0 || value === null) {
    return void 0;
  }
  if (typeof value !== "string") {
    throw new RouteError(`${where}.session must be a session's name`);
  }
  try {
    return cleanSessionName(value);
  } catch (error) {
    throw new RouteError(`${where}.session: ${error.message}`);
  }
}
function parseRouteRole(value, where, session) {
  if (value === void 0 || value === null) {
    return void 0;
  }
  if (session !== void 0 && session !== null) {
    throw new RouteError(
      `${where}: give session or role, not both (session pins one session; role lets the role's dispatch pick)`
    );
  }
  if (typeof value !== "string" || !ROLE_NAME.test(value)) {
    throw new RouteError(
      `${where}.role must be a role's name (lowercase letters, digits and dashes, starting with a letter)`
    );
  }
  if (value === GENERIC_ROLE) {
    throw new RouteError(
      `${where}.role: generic means no role, so no route can name it; name a session instead`
    );
  }
  return value;
}
function routeNames(from) {
  return {
    ...from?.session !== void 0 && { session: from.session },
    ...from?.role !== void 0 && { role: from.role }
  };
}
function parseRouteSpec(map2, where, options) {
  const route = map2.route ?? options.default;
  if (typeof route !== "string" || !ROUTES.includes(route)) {
    throw new RouteError(`${where}.route must be one of ${options.allowed.join(", ")}`);
  }
  if (!options.allowed.includes(route)) {
    const reason = options.refused?.[route];
    throw new RouteError(
      `${where}.route: ${route} is not allowed here${reason ? ` (${reason})` : ""}; use ${options.allowed.join(", ")}`
    );
  }
  const spec = { route };
  const session = parseRouteSession(map2.session, where);
  if (session !== void 0) {
    spec.session = session;
  }
  const role = parseRouteRole(map2.role, where, map2.session);
  if (role !== void 0) {
    spec.role = role;
  }
  for (const helper of HELPER_ROUTES) {
    if (map2[helper] === void 0) {
      continue;
    }
    if (!options.allowed.includes(helper)) {
      throw new RouteError(`${where}.${helper}: route ${helper} is not allowed here`);
    }
    spec[helper] = parseDefinition(map2[helper], `${where}.${helper}`, options);
  }
  const flat = parseFlatDefinition(map2, where, options);
  if (flat !== void 0) {
    if (!isHelperRoute(spec.route)) {
      throw new RouteError(
        `${where}: instructions and model apply only to route ${HELPER_ROUTES.filter((r) => options.allowed.includes(r)).join(" or ")}`
      );
    }
    if (spec[spec.route] !== void 0) {
      throw new RouteError(
        `${where}: route ${spec.route} is defined under ${spec.route}:, so leave out the flat instructions and model`
      );
    }
    spec[spec.route] = flat;
  }
  if (isHelperRoute(spec.route) && spec[spec.route] === void 0 && !options.definitionOptional) {
    throw new RouteError(
      `${where}: route ${spec.route} needs instructions (under ${spec.route}:, or instructions / instructions-file)`
    );
  }
  return spec;
}
function isHelperRoute(route) {
  return route === "delegate" || route === "triage";
}
function parseDefinition(value, where, options) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new RouteError(
      `${where} must be a map with instructions or instructions-file, and model`
    );
  }
  const map2 = value;
  checkUnknownKeys(
    map2,
    ["instructions", "instructions-file", "model"],
    where,
    (message) => new RouteError(message)
  );
  const definition = parseFlatDefinition(map2, where, options);
  if (definition === void 0) {
    throw new RouteError(`${where} needs instructions or instructions-file`);
  }
  return definition;
}
function parseFlatDefinition(map2, where, options) {
  if (map2["instructions-file"] !== void 0 && map2.instructions !== void 0) {
    throw new RouteError(`${where}: set instructions or instructions-file, not both`);
  }
  let instructions;
  if (map2["instructions-file"] !== void 0) {
    const text3 = options.readInstructions(map2["instructions-file"], `${where}.instructions-file`);
    if (text3.trim() === "") {
      throw new RouteError(`${where}.instructions-file is empty`);
    }
    instructions = text3.trim();
  } else if (map2.instructions !== void 0) {
    if (typeof map2.instructions !== "string" || map2.instructions.trim() === "") {
      throw new RouteError(`${where}.instructions must be a non-empty text`);
    }
    instructions = map2.instructions.trim();
  }
  let model;
  if (map2.model !== void 0) {
    if (typeof map2.model !== "string" || map2.model.trim() === "") {
      throw new RouteError(`${where}.model must be a model name`);
    }
    model = map2.model.trim();
  }
  if (instructions === void 0) {
    if (model !== void 0) {
      throw new RouteError(`${where}.model needs instructions or instructions-file too`);
    }
    return void 0;
  }
  return { instructions, ...model !== void 0 && { model } };
}
function parseLooseRouteSpec(map2, where, options) {
  const loose = { ...options, definitionOptional: true };
  const modelOnly = map2.model !== void 0 && map2.instructions === void 0 && map2["instructions-file"] === void 0;
  if (!modelOnly) {
    return parseRouteSpec(map2, where, loose);
  }
  if (typeof map2.model !== "string" || map2.model.trim() === "") {
    throw new RouteError(`${where}.model must be a model name`);
  }
  const { model, ...rest } = map2;
  const spec = parseRouteSpec(rest, where, loose);
  if (!isHelperRoute(spec.route)) {
    throw new RouteError(`${where}: model applies only to route triage or delegate`);
  }
  if (spec[spec.route] !== void 0) {
    throw new RouteError(
      `${where}: route ${spec.route} is defined under ${spec.route}:, so leave out the flat model`
    );
  }
  spec[spec.route] = { model: model.trim() };
  return spec;
}
function looseRouteDefinition(spec) {
  return isHelperRoute(spec.route) ? spec[spec.route] : void 0;
}
var ROUTES, HELPER_ROUTES, ROUTE_SPEC_KEYS, RouteError;
var init_routes = __esm({
  "src/shared/routes.ts"() {
    "use strict";
    init_identity();
    init_roles();
    init_unknown_keys();
    ROUTES = ["agent", "delegate", "triage", "deterministic"];
    HELPER_ROUTES = ["delegate", "triage"];
    ROUTE_SPEC_KEYS = [
      "route",
      "delegate",
      "triage",
      "instructions",
      "instructions-file",
      "model",
      "session",
      "role"
    ];
    __name(parseRouteSession, "parseRouteSession");
    __name(parseRouteRole, "parseRouteRole");
    __name(routeNames, "routeNames");
    RouteError = class extends Error {
      static {
        __name(this, "RouteError");
      }
      name = "RouteError";
    };
    __name(parseRouteSpec, "parseRouteSpec");
    __name(isHelperRoute, "isHelperRoute");
    __name(parseDefinition, "parseDefinition");
    __name(parseFlatDefinition, "parseFlatDefinition");
    __name(parseLooseRouteSpec, "parseLooseRouteSpec");
    __name(looseRouteDefinition, "looseRouteDefinition");
  }
});

// src/shared/apps.ts
function isDirectLink(value) {
  return value === DIRECT_LINK_MAIN || DIRECT_LINK_NAME.test(value);
}
function extensionOf(file) {
  const name = file.slice(file.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}
function contentTypeOf(file) {
  return CONTENT_TYPES[extensionOf(file)];
}
function checkAppId(id) {
  if (!APP_ID.test(id)) {
    return `app id ${JSON.stringify(id)} must be 3-40 of a-z, 0-9 and -, starting with a letter`;
  }
  return void 0;
}
function checkMount(mount) {
  const quoted = JSON.stringify(mount);
  if (mount.length > 200) {
    return `mount ${quoted} is longer than 200 characters`;
  }
  if (!mount.startsWith("/") || !mount.endsWith("/")) {
    return `mount ${quoted} must start and end with /`;
  }
  if (mount === "/") {
    return "mount / would take the whole base path; choose a path such as /proto/cats/";
  }
  const segments = mount.slice(1, -1).split("/");
  if (segments.length > 6) {
    return `mount ${quoted} has more than 6 segments`;
  }
  for (const segment of segments) {
    if (!MOUNT_SEGMENT.test(segment)) {
      return `mount ${quoted}: each segment must be lower case a-z, 0-9, ., _ or -, not starting with ., _ or - (got ${JSON.stringify(segment)})`;
    }
  }
  for (const reserved of RESERVED_MOUNTS) {
    if (mount.startsWith(reserved)) {
      return `mount ${quoted} is reserved (${reserved} belongs to teleclaude)`;
    }
  }
  return void 0;
}
function mountsOverlap(a, b) {
  return a.startsWith(b) || b.startsWith(a);
}
function checkFilePath(file) {
  const quoted = JSON.stringify(file);
  if (file.length === 0 || file.length > 300) {
    return `file ${quoted} must be a relative path of up to 300 characters`;
  }
  const segments = file.split("/");
  if (segments.length > MAX_APP_DEPTH) {
    return `file ${quoted} is more than ${MAX_APP_DEPTH} folders deep`;
  }
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      return `file ${quoted} may not contain . or .. segments`;
    }
    if (!FILE_SEGMENT.test(segment)) {
      return `file ${quoted}: names may use letters, digits, ., _ and -, and not start with a dot`;
    }
  }
  if (segments[0].startsWith(TC_SEGMENT)) {
    return `file ${quoted}: names starting with _tc belong to teleclaude`;
  }
  if (contentTypeOf(file) === void 0) {
    return `file ${quoted}: extension not allowed (allowed: ${Object.keys(CONTENT_TYPES).join(" ")})`;
  }
  return void 0;
}
function parseBytes(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : void 0;
  }
  if (typeof value !== "string") {
    return void 0;
  }
  const match = /^\s*(\d+)\s*(B|KiB|MiB|GiB|KB|MB|GB)?\s*$/.exec(value);
  if (match === null) {
    return void 0;
  }
  const units = {
    B: 1,
    KiB: 1024,
    MiB: 1024 ** 2,
    GiB: 1024 ** 3,
    KB: 1e3,
    MB: 1e3 ** 2,
    GB: 1e3 ** 3
  };
  const bytes = Number(match[1]) * units[match[2] ?? "B"];
  return bytes > 0 ? bytes : void 0;
}
function parseAccess(value) {
  if (value === void 0 || value === "owner") {
    return "owner";
  }
  if (value === "public" || value === "any") {
    return value;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { error: 'access must be "owner", "any", "public" or {users, dm, group, app, chats}' };
  }
  const map2 = value;
  const unknown = Object.keys(map2).filter(
    (key) => !["users", "dm", "group", "app", "chats"].includes(key)
  );
  if (unknown.length > 0) {
    return { error: `access: unknown ${unknown.join(", ")} (users, dm, group, app, chats)` };
  }
  const ids = /* @__PURE__ */ __name((key, positive) => {
    const list3 = map2[key] ?? [];
    if (!Array.isArray(list3) || list3.length > 200 || !list3.every(
      (id) => typeof id === "number" && Number.isSafeInteger(id) && (positive ? id > 0 : id < 0)
    )) {
      return `access.${key} must be a list of ${positive ? "Telegram user ids" : "group chat ids (negative)"}`;
    }
    return list3;
  }, "ids");
  const users = ids("users", true);
  const chats = ids("chats", false);
  if (typeof users === "string") {
    return { error: users };
  }
  if (typeof chats === "string") {
    return { error: chats };
  }
  for (const key of ["dm", "group", "app"]) {
    if (map2[key] !== void 0 && typeof map2[key] !== "boolean") {
      return { error: `access.${key} must be true or false` };
    }
  }
  return {
    users,
    dm: map2.dm === true,
    group: map2.group === true,
    ...map2.app === true && { app: true },
    chats
  };
}
function parseRate(value) {
  if (typeof value !== "string") {
    return void 0;
  }
  const match = /^\s*(\d{1,6})\s*\/\s*(s|sec|min|m|h|hour)\s*$/.exec(value);
  if (match === null || Number(match[1]) < 1) {
    return void 0;
  }
  const unit = match[2];
  const windowMs = unit.startsWith("s") ? 1e3 : unit.startsWith("h") ? 36e5 : 6e4;
  return { count: Number(match[1]), windowMs };
}
var MODEL_ROUTE_TYPES, DEFAULT_RELAY_LIMITS, DIRECT_LINK_NAME, DIRECT_LINK_MAIN, DEFAULT_MAX_APPS, DEFAULT_MAX_APP_BYTES, DAY_MS, DEFAULT_UNUSED_AFTER_MS, MAX_APP_DEPTH, MAX_ANSWER_BYTES, ASYNC_ANSWER_TTL_MS, EVENT_BUFFER_TTL_MS, EVENT_BUFFER_BYTES, MAX_PUSH_BYTES, TICKET_TTL_MS, SESSION_MAX_MS, BEARER_TTL_MS, TC_SEGMENT, RESERVED_MOUNTS, MOUNT_SEGMENT, APP_ID, FILE_SEGMENT, CONTENT_TYPES, CORE_HANDLER_TYPES;
var init_apps = __esm({
  "src/shared/apps.ts"() {
    "use strict";
    init_code_commands();
    init_routes();
    MODEL_ROUTE_TYPES = ["triage", "delegate", "agent"];
    DEFAULT_RELAY_LIMITS = {
      // 4x the largest size of the test's matrix (4KiB); 16KiB and 64KiB were measured too.
      maxMessageBytes: 16 * 1024,
      // 2x a realtime game's 30 a second (120 a second was measured); 2 seconds' worth of burst.
      rate: 60,
      burst: 120,
      // Nothing was ever left unsent on loopback: 64 messages at the cap, ~8s of a 4KiB 30/s stream.
      sendBufferBytes: 1024 * 1024,
      // A 32-page group at 30/s each (29k deliveries/s) was measured.
      connectionsPerGroup: 32,
      // Structural, not load: a few tabs per person, a lobby page watching a few rooms.
      socketsPerPerson: 4,
      groupsPerSocket: 16,
      // Joins took at most 17ms on loopback; the tunnel's and phones' connect time is unmeasured.
      ticketTtlMs: 3e4,
      admitTimeoutMs: 15e3,
      admissionsPerMinute: 60,
      // The bot's: within the measured ~30k deliveries/s and 75MiB/s at about a third of a core
      // (a delivery counts at least 2KiB); an app gets a quarter of it.
      appBytesPerSecond: 16 * 1024 * 1024,
      botBytesPerSecond: 64 * 1024 * 1024
    };
    DIRECT_LINK_NAME = /^[A-Za-z0-9_]{3,30}$/;
    DIRECT_LINK_MAIN = "main-app";
    __name(isDirectLink, "isDirectLink");
    DEFAULT_MAX_APPS = 30;
    DEFAULT_MAX_APP_BYTES = 20 * 1024 * 1024;
    DAY_MS = 24 * 60 * 60 * 1e3;
    DEFAULT_UNUSED_AFTER_MS = 7 * DAY_MS;
    MAX_APP_DEPTH = 8;
    MAX_ANSWER_BYTES = 256 * 1024;
    ASYNC_ANSWER_TTL_MS = 10 * 60 * 1e3;
    EVENT_BUFFER_TTL_MS = 10 * 60 * 1e3;
    EVENT_BUFFER_BYTES = 4 * 1024 * 1024;
    MAX_PUSH_BYTES = 64 * 1024;
    TICKET_TTL_MS = 10 * 60 * 1e3;
    SESSION_MAX_MS = 7 * DAY_MS;
    BEARER_TTL_MS = 15 * 60 * 1e3;
    TC_SEGMENT = "_tc";
    RESERVED_MOUNTS = ["/webhooks/", "/health/", "/_tc/"];
    MOUNT_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,62}$/;
    APP_ID = /^[a-z][a-z0-9-]{2,39}$/;
    FILE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
    CONTENT_TYPES = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".mjs": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".gif": "image/gif",
      ".webp": "image/webp",
      ".ico": "image/x-icon",
      ".woff2": "font/woff2",
      ".txt": "text/plain; charset=utf-8",
      ".map": "application/json; charset=utf-8"
    };
    __name(extensionOf, "extensionOf");
    __name(contentTypeOf, "contentTypeOf");
    __name(checkAppId, "checkAppId");
    __name(checkMount, "checkMount");
    __name(mountsOverlap, "mountsOverlap");
    __name(checkFilePath, "checkFilePath");
    __name(parseBytes, "parseBytes");
    __name(parseAccess, "parseAccess");
    __name(parseRate, "parseRate");
    CORE_HANDLER_TYPES = [
      "static-json",
      "extension",
      "code",
      ...MODEL_ROUTE_TYPES
    ];
  }
});

// src/shared/boosts.ts
var BOOST_THANKS_ROUTES, BOOST_PLACEHOLDERS;
var init_boosts = __esm({
  "src/shared/boosts.ts"() {
    "use strict";
    BOOST_THANKS_ROUTES = ["deterministic"];
    BOOST_PLACEHOLDERS = ["name", "first_name", "username", "group", "count"];
  }
});

// src/shared/session-trust.ts
var TRIGGER_KINDS, PEOPLE_ACCESS;
var init_session_trust = __esm({
  "src/shared/session-trust.ts"() {
    "use strict";
    init_roles();
    TRIGGER_KINDS = [
      "github-webhook",
      "github-poll",
      "event-source",
      "watch-backlog",
      "poll-closed",
      "peer-bot",
      "telegram-event"
    ];
    PEOPLE_ACCESS = ["owner", "creator", "dm", "group", "stranger"];
  }
});

// src/shared/grants.ts
function isCapability(value) {
  return CAPABILITIES.includes(value);
}
function parseGrants(value, where, helpers) {
  if (value === void 0 || value === null) {
    return void 0;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    helpers.fail(`${where} must be a map of capabilities (${CAPABILITIES.join(", ")})`);
  }
  const grants = /* @__PURE__ */ new Map();
  for (const [capability, list3] of Object.entries(value)) {
    const at = `${where}.${capability}`;
    if (!isCapability(capability)) {
      helpers.fail(`${at}: ${capability} is not a capability (${CAPABILITIES.join(", ")})`);
    }
    if (list3 === null || list3 === void 0) {
      continue;
    }
    if (!Array.isArray(list3)) {
      helpers.fail(`${at} must be a list of entries ({ people: [...] }, { role: ... }, ...)`);
    }
    const entries = list3.map((entry, index) => parseEntry(entry, `${at}[${index}]`, helpers));
    if (entries.length > 0) {
      grants.set(capability, entries);
    }
  }
  return grants.size === 0 ? void 0 : grants;
}
function parseEntry(entry, at, helpers) {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return helpers.fail(`${at} must be a map with one of ${ENTRY_KEYS.join(", ")}`);
  }
  const keys = Object.keys(entry);
  const [key] = keys;
  if (keys.length !== 1 || !ENTRY_KEYS.includes(key ?? "")) {
    return helpers.fail(`${at} must have exactly one of ${ENTRY_KEYS.join(", ")}`);
  }
  const value = entry[key];
  switch (key) {
    case "people": {
      if (!Array.isArray(value) || value.length === 0) {
        return helpers.fail(`${at}.people must be a list of ${PEOPLE_ACCESS.join(", ")}`);
      }
      const people = [];
      for (const level of value) {
        if (!PEOPLE_ACCESS.includes(level)) {
          return helpers.fail(
            `${at}.people: ${String(level)} is not one of ${PEOPLE_ACCESS.join(", ")}`
          );
        }
        if (!people.includes(level)) {
          people.push(level);
        }
      }
      return { people };
    }
    case "role": {
      if (typeof value !== "string") {
        return helpers.fail(`${at}.role must be a role's name`);
      }
      const problem = helpers.roleProblem(value);
      if (problem !== void 0) {
        return helpers.fail(`${at}.role: ${problem}`);
      }
      return { role: value };
    }
    case "sandbox": {
      if (typeof value !== "string") {
        return helpers.fail(`${at}.sandbox must be a sandbox profile's name`);
      }
      const problem = helpers.sandboxProblem(value);
      if (problem !== void 0) {
        return helpers.fail(`${at}.sandbox: ${problem}`);
      }
      return { sandbox: value };
    }
    default: {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
        return helpers.fail(`${at}.person must be a person's numeric Telegram user ID`);
      }
      return { person: value };
    }
  }
}
var CAPABILITIES, DEFAULT_PERMISSION_TIMEOUT_MS, ENTRY_KEYS;
var init_grants = __esm({
  "src/shared/grants.ts"() {
    "use strict";
    init_session_trust();
    CAPABILITIES = ["images.generate"];
    __name(isCapability, "isCapability");
    DEFAULT_PERMISSION_TIMEOUT_MS = 5 * 60 * 1e3;
    ENTRY_KEYS = ["people", "role", "sandbox", "person"];
    __name(parseGrants, "parseGrants");
    __name(parseEntry, "parseEntry");
  }
});

// src/shared/custody.ts
var import_yaml3, PLAN_NAME;
var init_custody = __esm({
  "src/shared/custody.ts"() {
    "use strict";
    import_yaml3 = __toESM(require_dist(), 1);
    init_grants();
    init_ndjson();
    init_traces();
    PLAN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
  }
});

// src/shared/exclude.ts
function isMap3(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function list(value, where, what) {
  if (value === void 0 || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${where} must be a list of ${what}`);
  }
  return value;
}
function parseExclude(value, where) {
  if (value === void 0 || value === null) {
    return void 0;
  }
  if (!isMap3(value)) {
    throw new Error(`${where} must be a map with chats, senders and kinds`);
  }
  for (const key of Object.keys(value)) {
    if (!KEYS.includes(key)) {
      throw new Error(`${where}.${key} is not a key here (known: ${KEYS.join(", ")})`);
    }
  }
  const chatIds = [];
  const usernames = [];
  for (const [index, chat] of list(
    value.chats,
    `${where}.chats`,
    "chat ids and @usernames"
  ).entries()) {
    if (typeof chat === "number" && Number.isSafeInteger(chat) && chat !== 0) {
      chatIds.push(chat);
    } else if (typeof chat === "string" && /^@[A-Za-z0-9_]{3,64}$/.test(chat)) {
      usernames.push(chat.slice(1).toLowerCase());
    } else {
      throw new Error(`${where}.chats[${index}]: a chat is a chat id or an @username`);
    }
  }
  const senders = list(value.senders, `${where}.senders`, EXCLUDE_SENDERS.join(", "));
  for (const sender of senders) {
    if (!EXCLUDE_SENDERS.includes(sender)) {
      throw new Error(
        `${where}.senders: ${String(sender)} is not one of ${EXCLUDE_SENDERS.join(", ")}`
      );
    }
  }
  const known2 = [...MESSAGE_KINDS, "other"];
  const kinds = list(value.kinds, `${where}.kinds`, "message kinds");
  for (const kind of kinds) {
    if (typeof kind !== "string" || !known2.includes(kind)) {
      throw new Error(
        `${where}.kinds: ${String(kind)} is not a message kind (${known2.join(", ")})`
      );
    }
  }
  return {
    chatIds,
    usernames,
    senders,
    kinds
  };
}
var MESSAGE_KINDS, EXCLUDE_SENDERS, KEYS;
var init_exclude = __esm({
  "src/shared/exclude.ts"() {
    "use strict";
    MESSAGE_KINDS = [
      "text",
      "photo",
      "video",
      "voice",
      "video_note",
      "audio",
      "document",
      "animation",
      "sticker",
      "location",
      "venue",
      "contact",
      "poll",
      "dice",
      "story",
      "checklist",
      "gift"
    ];
    EXCLUDE_SENDERS = ["bots"];
    KEYS = ["chats", "senders", "kinds"];
    __name(isMap3, "isMap");
    __name(list, "list");
    __name(parseExclude, "parseExclude");
  }
});

// src/shared/guard.ts
var GUARD_DECISIONS, GUARD_ROUTES, GUARD_SOURCE_KEYS, DEFAULT_GUARD_MAX_PER_MINUTE;
var init_guard = __esm({
  "src/shared/guard.ts"() {
    "use strict";
    GUARD_DECISIONS = ["approve", "decline", "queue"];
    GUARD_ROUTES = ["deterministic", "triage"];
    GUARD_SOURCE_KEYS = ["owner-invited", "link", "direct"];
    DEFAULT_GUARD_MAX_PER_MINUTE = 20;
  }
});

// src/shared/format.ts
function formatText(source, format) {
  switch (format ?? "plain") {
    case "markdown":
      return parseMarkdown(source);
    case "html":
      return parseHtml(source);
    default:
      return { text: source, entities: [] };
  }
}
function parseMarkdown(source) {
  const out2 = new Builder();
  const lines = source.split("\n");
  let i = 0;
  let pending = [];
  const flushText = /* @__PURE__ */ __name(() => {
    if (pending.length > 0) {
      inline(pending.join("\n"), out2);
      pending = [];
    }
  }, "flushText");
  const newlineBefore = /* @__PURE__ */ __name(() => {
    if (out2.text !== "" || pending.length > 0) {
      out2.text += "\n";
    }
  }, "newlineBefore");
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^```([\w+#.-]*)\s*$/.exec(line);
    if (fence !== null) {
      const close = lines.findIndex((l, j) => j > i && /^```\s*$/.test(l));
      if (close !== -1) {
        flushText();
        newlineBefore();
        const start = out2.text.length;
        out2.text += lines.slice(i + 1, close).join("\n");
        out2.add("pre", start, fence[1] ? { language: fence[1] } : {});
        i = close + 1;
        continue;
      }
    }
    if (/^> ?/.test(line)) {
      const quoted = [];
      while (i < lines.length && /^> ?/.test(lines[i])) {
        quoted.push(bullet(lines[i].replace(/^> ?/, "")));
        i++;
      }
      flushText();
      newlineBefore();
      const start = out2.text.length;
      inline(quoted.join("\n"), out2);
      out2.add("blockquote", start);
      continue;
    }
    if (pending.length === 0 && out2.text !== "") {
      out2.text += "\n";
    }
    pending.push(bullet(line));
    i++;
  }
  flushText();
  return out2.result();
}
function bullet(line) {
  return line.replace(/^(\s*)[-*+] (?=\S)/, "$1\u2022 ");
}
function inline(source, out2) {
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    if (char === "\\" && i + 1 < source.length) {
      out2.text += source[i + 1];
      i += 2;
      continue;
    }
    if (char === "`") {
      const close = source.indexOf("`", i + 1);
      if (close > i + 1) {
        const start = out2.text.length;
        out2.text += source.slice(i + 1, close);
        out2.add("code", start);
        i = close + 1;
        continue;
      }
    }
    if (char === "!" && source[i + 1] === "[") {
      const link = linkAt(source, i + 1);
      const id = link === void 0 ? void 0 : EMOJI_URL.exec(link.url)?.[1];
      if (link !== void 0 && id !== void 0 && CUSTOM_EMOJI_ID.test(id)) {
        const start = out2.text.length;
        out2.text += link.label;
        out2.add("custom_emoji", start, { custom_emoji_id: id });
        i = link.end;
        continue;
      }
    }
    if (char === "[") {
      const link = linkAt(source, i);
      if (link !== void 0 && !EMOJI_URL.test(link.url)) {
        const start = out2.text.length;
        inline(link.label, out2);
        out2.add("text_link", start, { url: link.url });
        i = link.end;
        continue;
      }
    }
    const marker = MARKERS.find((m) => source.startsWith(m.open, i));
    if (marker !== void 0) {
      const close = closingMarker(source, i + marker.open.length, marker.open);
      if (close !== -1) {
        const start = out2.text.length;
        inline(source.slice(i + marker.open.length, close), out2);
        out2.add(marker.type, start);
        i = close + marker.open.length;
        continue;
      }
    }
    out2.text += char;
    i++;
  }
}
function closingMarker(source, from, marker) {
  if (marker === "_" && from >= 2 && /\w/.test(source[from - 2])) {
    return -1;
  }
  if (/\s/.test(source[from] ?? " ")) {
    return -1;
  }
  let at = from;
  while (true) {
    let found = source.indexOf(marker, at);
    if (found === -1) {
      return -1;
    }
    if (marker.length === 2) {
      while (source[found + marker.length] === marker[0]) {
        found++;
      }
    }
    if (/\s/.test(source[found - 1] ?? " ")) {
      at = found + 1;
      continue;
    }
    const escaped = source[found - 1] === "\\";
    const partOfDouble = marker.length === 1 && (source[found + 1] === marker || found > from && source[found - 1] === marker);
    if (found > from && !escaped && !partOfDouble) {
      if (marker === "_" && /\w/.test(source[found + 1] ?? "")) {
        at = found + 1;
        continue;
      }
      return found;
    }
    at = found + 1;
  }
}
function linkAt(source, start) {
  const middle = source.indexOf("](", start + 1);
  if (middle === -1 || source.slice(start + 1, middle).includes("\n")) {
    return void 0;
  }
  const close = source.indexOf(")", middle + 2);
  if (close === -1) {
    return void 0;
  }
  const url = source.slice(middle + 2, close).trim();
  const label = source.slice(start + 1, middle);
  if (label === "" || !SAFE_URL.test(url)) {
    return void 0;
  }
  return { label, url, end: close + 1 };
}
function parseHtml(source) {
  const out2 = new Builder();
  const stack = [];
  const dropped = /* @__PURE__ */ new Set();
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    if (char === "&") {
      const end2 = source.indexOf(";", i);
      const ref = end2 === -1 ? void 0 : decodeRef(source.slice(i + 1, end2));
      if (ref === void 0) {
        throw new FormatError(`a stray "&" at character ${i + 1}: write &amp;`);
      }
      out2.text += ref;
      i = end2 + 1;
      continue;
    }
    if (char !== "<") {
      out2.text += char;
      i++;
      continue;
    }
    const end = source.indexOf(">", i);
    if (end === -1) {
      throw new FormatError(`a stray "<" at character ${i + 1}: write &lt;`);
    }
    const tag = source.slice(i + 1, end).trim();
    i = end + 1;
    if (tag.startsWith("/")) {
      const name2 = tag.slice(1).trim().toLowerCase();
      const open5 = stack.pop();
      if (open5 === void 0 || open5.name !== name2) {
        throw new FormatError(`</${name2}> does not close the open tag`);
      }
      if (open5.type === "") {
        continue;
      }
      if (!(open5.name === "code" && stack.at(-1)?.name === "pre" && open5.extra.language)) {
        out2.add(open5.type, open5.start, open5.extra);
      } else {
        stack.at(-1).extra.language = open5.extra.language;
      }
      continue;
    }
    const match = /^([a-z][a-z0-9-]*)\s*(.*?)\s*(\/?)$/is.exec(tag);
    if (match === null) {
      throw new FormatError(`<${tag}> is not a tag`);
    }
    const name = match[1].toLowerCase();
    if (name === "br") {
      out2.text += "\n";
      continue;
    }
    const attributes = parseAttributes(match[2]);
    const opened = openTag(name, attributes, out2.text.length);
    if (opened.type === "") {
      dropped.add(opened.note ?? `<${name}>`);
      if (match[3] === "/" || VOID_TAGS.has(name)) {
        continue;
      }
    }
    stack.push(opened);
  }
  const unclosed = stack.filter((open5) => open5.type !== "");
  if (unclosed.length > 0) {
    throw new FormatError(`<${unclosed.at(-1).name}> is never closed`);
  }
  const result = out2.result();
  return dropped.size === 0 ? result : { ...result, dropped: [...dropped] };
}
function openTag(name, attributes, start) {
  if (name === "a") {
    const url = attributes.href ?? "";
    if (!SAFE_URL.test(url)) {
      return {
        name,
        type: "",
        start,
        extra: {},
        note: "<a> without an https://, http://, tg:// or mailto: link"
      };
    }
    return { name, type: "text_link", start, extra: { url } };
  }
  if (name === "span") {
    if (attributes.class !== "tg-spoiler") {
      return { name, type: "", start, extra: {}, note: '<span> other than class="tg-spoiler"' };
    }
    return { name, type: "spoiler", start, extra: {} };
  }
  if (name === "tg-emoji") {
    const id = attributes["emoji-id"] ?? "";
    if (!CUSTOM_EMOJI_ID.test(id)) {
      return {
        name,
        type: "",
        start,
        extra: {},
        note: "<tg-emoji> without an emoji-id of digits"
      };
    }
    return { name, type: "custom_emoji", start, extra: { custom_emoji_id: id } };
  }
  if (name === "blockquote" && "expandable" in attributes) {
    return { name, type: "expandable_blockquote", start, extra: {} };
  }
  if (name === "code" && attributes.class?.startsWith("language-")) {
    return { name, type: "code", start, extra: { language: attributes.class.slice(9) } };
  }
  const type = SIMPLE_TAGS[name];
  if (type === void 0) {
    return { name, type: "", start, extra: {}, note: `<${name}>` };
  }
  return { name, type, start, extra: {} };
}
function parseAttributes(source) {
  const attributes = {};
  const pattern = /([a-z-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/gi;
  for (const match of source.matchAll(pattern)) {
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    attributes[match[1].toLowerCase()] = decodeAll(value);
  }
  return attributes;
}
function decodeRef(ref) {
  if (ref.startsWith("#x") || ref.startsWith("#X")) {
    const code = Number.parseInt(ref.slice(2), 16);
    return Number.isFinite(code) && code > 0 && code <= 1114111 ? String.fromCodePoint(code) : void 0;
  }
  if (ref.startsWith("#")) {
    const code = Number.parseInt(ref.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 1114111 ? String.fromCodePoint(code) : void 0;
  }
  return NAMED_REFS[ref];
}
function decodeAll(value) {
  return value.replace(/&([#a-zA-Z0-9]+);/g, (whole, ref) => decodeRef(ref) ?? whole);
}
var TEXT_FORMATS, CUSTOM_EMOJI_ID, EMOJI_URL, FormatError, SAFE_URL, MARKERS, Builder, SIMPLE_TAGS, NAMED_REFS, VOID_TAGS;
var init_format = __esm({
  "src/shared/format.ts"() {
    "use strict";
    TEXT_FORMATS = ["plain", "markdown", "html"];
    CUSTOM_EMOJI_ID = /^[0-9]{1,20}$/;
    EMOJI_URL = /^tg:\/\/emoji\?id=(.*)$/i;
    FormatError = class extends Error {
      static {
        __name(this, "FormatError");
      }
      name = "FormatError";
    };
    __name(formatText, "formatText");
    SAFE_URL = /^(https?:\/\/|tg:\/\/|mailto:)[^\s]+$/i;
    MARKERS = [
      { open: "**", type: "bold" },
      { open: "~~", type: "strikethrough" },
      { open: "||", type: "spoiler" },
      { open: "__", type: "italic" },
      { open: "*", type: "italic" },
      { open: "_", type: "italic" }
    ];
    Builder = class {
      static {
        __name(this, "Builder");
      }
      text = "";
      entities = [];
      add(type, start, extra = {}) {
        const length = this.text.length - start;
        if (length > 0) {
          this.entities.push({ type, offset: start, length, ...extra });
        }
      }
      result() {
        const entities = [...this.entities].sort((a, b) => a.offset - b.offset || b.length - a.length);
        return { text: this.text, entities };
      }
    };
    __name(parseMarkdown, "parseMarkdown");
    __name(bullet, "bullet");
    __name(inline, "inline");
    __name(closingMarker, "closingMarker");
    __name(linkAt, "linkAt");
    SIMPLE_TAGS = {
      b: "bold",
      strong: "bold",
      i: "italic",
      em: "italic",
      u: "underline",
      ins: "underline",
      s: "strikethrough",
      strike: "strikethrough",
      del: "strikethrough",
      "tg-spoiler": "spoiler",
      code: "code",
      pre: "pre",
      blockquote: "blockquote"
    };
    NAMED_REFS = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
    __name(parseHtml, "parseHtml");
    VOID_TAGS = /* @__PURE__ */ new Set(["hr", "img", "input", "meta", "link", "wbr"]);
    __name(openTag, "openTag");
    __name(parseAttributes, "parseAttributes");
    __name(decodeRef, "decodeRef");
    __name(decodeAll, "decodeAll");
  }
});

// src/shared/inline.ts
function parseInlineConfig(value, where, options = {}) {
  const map2 = expectMap(value, where);
  rejectUnknown(map2, KEYS2, where);
  const placeholder = map2.placeholder;
  if (placeholder !== void 0 && (typeof placeholder !== "string" || placeholder.length > MAX_PLACEHOLDER)) {
    throw new Error(`${where}.placeholder must be text of at most ${MAX_PLACEHOLDER} characters`);
  }
  const feedback = map2.feedback;
  if (feedback !== void 0 && (typeof feedback !== "number" || !INLINE_FEEDBACK_VALUES.includes(feedback))) {
    throw new Error(`${where}.feedback must be one of ${INLINE_FEEDBACK_VALUES.join(", ")}`);
  }
  const groupUsers = flag(map2["group-users"], `${where}.group-users`);
  const menu = map2.menu ?? false;
  if (typeof menu !== "boolean" && (typeof menu !== "string" || !INLINE_KEYWORD.test(menu))) {
    throw new Error(`${where}.menu must be true, false or the keyword of a handler`);
  }
  const cacheMs = map2.cache === void 0 ? DEFAULT_INLINE_CACHE_MS : parseCache(map2.cache, `${where}.cache`);
  if (map2.discovery !== void 0 && map2.discovery !== "keywords" && map2.discovery !== "triage") {
    throw new Error(`${where}.discovery must be keywords or triage`);
  }
  const discovery = map2.discovery === "triage" ? "triage" : "keywords";
  const handlers = /* @__PURE__ */ new Map();
  if (map2.handlers !== void 0 && map2.handlers !== null) {
    for (const [keyword, raw] of Object.entries(expectMap(map2.handlers, `${where}.handlers`))) {
      const at = `${where}.handlers.${keyword}`;
      if (!INLINE_KEYWORD.test(keyword)) {
        throw new Error(`${at}: keywords are 1-32 lower-case letters, digits, _ or -`);
      }
      handlers.set(keyword, parseHandler(keyword, raw, at));
    }
  }
  if (handlers.size === 0 && options.allowEmpty !== true) {
    throw new Error(`${where}.handlers must name at least one handler`);
  }
  if (options.allowEmpty !== true) {
    checkInlineMenu({ menu, handlers }, where);
  }
  const fallback = map2.default;
  if (fallback !== void 0 && fallback !== "none") {
    if (typeof fallback !== "string" || !handlers.has(fallback)) {
      throw new Error(`${where}.default must be none or the keyword of a handler`);
    }
  }
  const stash = map2["sticker-stash"];
  let stickerStash = "owner";
  if (stash === "upload") {
    noteWarning(
      `${where}.sticker-stash: upload is no longer supported; stickers are posted to the owner's chat instead`
    );
  } else if (stash !== void 0 && stash !== "owner") {
    if (typeof stash !== "number" || !Number.isSafeInteger(stash) || stash === 0) {
      throw new Error(`${where}.sticker-stash must be owner or the id of a chat the bot posts to`);
    }
    stickerStash = { chatId: stash };
  }
  return {
    ...placeholder !== void 0 && { placeholder },
    ...feedback !== void 0 && { feedback },
    groupUsers,
    cacheMs,
    menu,
    discovery,
    handlers,
    ...typeof fallback === "string" && fallback !== "none" && { default: fallback },
    stickerStash
  };
}
function checkInlineMenu(config, where) {
  if (typeof config.menu === "string" && !config.handlers.has(config.menu)) {
    throw new Error(
      `${where}.menu: ${config.menu} is not the keyword of a handler (menu must be true, false or a handler's keyword)`
    );
  }
}
function parseHandler(keyword, value, where) {
  const map2 = expectMap(value, where);
  const type = map2.type;
  if (typeof type === "string" && LATER_TYPES[type] !== void 0) {
    throw new Error(`${where}: type ${type} is not supported yet: ${LATER_TYPES[type]}`);
  }
  if (typeof type !== "string" || TYPE_KEYS[type] === void 0) {
    throw new Error(`${where}.type must be one of ${Object.keys(TYPE_KEYS).join(", ")}`);
  }
  rejectUnknown(map2, [...COMMON_KEYS, ...TYPE_KEYS[type]], where);
  const description = map2.description;
  if (description !== void 0 && (typeof description !== "string" || description.length > MAX_TITLE)) {
    throw new Error(`${where}.description must be text of at most ${MAX_TITLE} characters`);
  }
  const common = {
    keyword,
    ...typeof description === "string" && { description },
    access: parseAccess2(map2.access, `${where}.access`)
  };
  if (common.access === "any" && !INLINE_ANY_TYPES.includes(type)) {
    throw new Error(
      `${where}.access: any is only for ${INLINE_ANY_TYPES.join(", ")} handlers (answered without a session or a model), not ${type}`
    );
  }
  switch (type) {
    case "static": {
      if (!Array.isArray(map2.results) || map2.results.length === 0) {
        throw new Error(`${where}.results must be a list of at least one result`);
      }
      if (map2.results.length > MAX_INLINE_RESULTS) {
        throw new Error(`${where}.results: at most ${MAX_INLINE_RESULTS} results`);
      }
      return {
        ...common,
        type,
        results: map2.results.map((result, i) => parseResult(result, `${where}.results[${i}]`))
      };
    }
    case "apps": {
      const offer = map2.offer ?? "both";
      if (!INLINE_APPS_OFFERS.includes(offer)) {
        throw new Error(`${where}.offer must be one of ${INLINE_APPS_OFFERS.join(", ")}`);
      }
      return { ...common, type, offer };
    }
    case "command": {
      const command2 = map2.command;
      if (typeof command2 !== "string" || !/^[a-z0-9_]{1,32}$/.test(command2)) {
        throw new Error(`${where}.command must name a command handled by code (commands:)`);
      }
      return { ...common, type, command: command2 };
    }
    default: {
      const pack = map2.pack;
      if (typeof pack !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(pack)) {
        throw new Error(`${where}.pack must be the name of a sticker set the bot made`);
      }
      const limit = map2.limit ?? MAX_INLINE_RESULTS;
      if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_INLINE_RESULTS) {
        throw new Error(`${where}.limit must be a whole number from 1 to ${MAX_INLINE_RESULTS}`);
      }
      return { ...common, type: "stickers", pack, limit };
    }
  }
}
function parseResult(value, where) {
  const map2 = expectMap(value, where);
  rejectUnknown(map2, RESULT_KEYS, where);
  const title = text(map2.title, `${where}.title`, MAX_TITLE);
  const description = map2.description === void 0 ? void 0 : text(map2.description, `${where}.description`, MAX_TITLE);
  const source = text(map2.text, `${where}.text`, MAX_MESSAGE);
  const format = map2.format ?? "plain";
  if (!TEXT_FORMATS.includes(format)) {
    throw new Error(`${where}.format must be one of ${TEXT_FORMATS.join(", ")}`);
  }
  let message;
  try {
    message = formatText(source, format);
  } catch (error) {
    throw new Error(`${where}.text: ${error.message}`);
  }
  if (message.text.trim() === "") {
    throw new Error(`${where}.text must not be empty`);
  }
  const url = map2.url === void 0 ? void 0 : linkUrl(map2.url, `${where}.url`);
  const thumbnail = map2.thumbnail === void 0 ? void 0 : linkUrl(map2.thumbnail, `${where}.thumbnail`);
  const button = map2.button === void 0 ? void 0 : text(map2.button, `${where}.button`, 64);
  if (button !== void 0 && url === void 0) {
    throw new Error(`${where}.button needs url`);
  }
  return {
    title,
    ...description !== void 0 && { description },
    message,
    ...url !== void 0 && { url },
    ...button !== void 0 && { button },
    ...thumbnail !== void 0 && { thumbnail }
  };
}
function parseAccess2(value, where) {
  if (value === void 0 || value === "access") {
    return "access";
  }
  if (value === "owner" || value === "any") {
    return value;
  }
  if (Array.isArray(value) && value.length > 0 && value.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)) {
    return { users: [...new Set(value)] };
  }
  throw new Error(`${where} must be owner, access, any, or a list of Telegram user ids`);
}
function parseCache(value, where) {
  const match = typeof value === "string" ? /^\s*(\d+)\s*([sm])\s*$/i.exec(value) : null;
  const amount = Number(match?.[1]);
  const ms = amount * (match?.[2]?.toLowerCase() === "m" ? 6e4 : 1e3);
  if (match === null || !Number.isSafeInteger(amount) || ms > MAX_INLINE_CACHE_MS) {
    throw new Error(`${where} must be a duration such as 0s, 30s or 5m, at most 60m`);
  }
  return ms;
}
function flag(value, where) {
  if (value === void 0) {
    return false;
  }
  if (typeof value !== "boolean") {
    throw new Error(`${where} must be true or false`);
  }
  return value;
}
function text(value, where, max) {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    throw new Error(`${where} must be text of 1-${max} characters`);
  }
  return value;
}
function linkUrl(value, where) {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:" || url.protocol === "tg:") {
        return value;
      }
    } catch {
    }
  }
  throw new Error(`${where} must be an http(s) or tg: link`);
}
function expectMap(value, where) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be a map`);
  }
  return value;
}
function rejectUnknown(map2, keys, where) {
  checkUnknownKeys(map2, keys, where, (message) => new Error(message));
}
var INLINE_APPS_OFFERS, INLINE_ANY_TYPES, DEFAULT_INLINE_CACHE_MS, MAX_INLINE_RESULTS, MAX_INLINE_CACHE_MS, INLINE_FEEDBACK_VALUES, INLINE_KEYWORD, MAX_PLACEHOLDER, MAX_TITLE, MAX_MESSAGE, KEYS2, COMMON_KEYS, TYPE_KEYS, RESULT_KEYS, LATER_TYPES;
var init_inline = __esm({
  "src/shared/inline.ts"() {
    "use strict";
    init_format();
    init_unknown_keys();
    INLINE_APPS_OFFERS = ["open", "share", "both"];
    INLINE_ANY_TYPES = ["static", "command", "apps"];
    DEFAULT_INLINE_CACHE_MS = 3e4;
    MAX_INLINE_RESULTS = 50;
    MAX_INLINE_CACHE_MS = 36e5;
    INLINE_FEEDBACK_VALUES = [0, 1, 10, 100, 1e3];
    INLINE_KEYWORD = /^[a-z0-9_-]{1,32}$/;
    MAX_PLACEHOLDER = 256;
    MAX_TITLE = 256;
    MAX_MESSAGE = 4096;
    KEYS2 = [
      "placeholder",
      "feedback",
      "group-users",
      "cache",
      "menu",
      "discovery",
      "handlers",
      "default",
      "sticker-stash"
    ];
    COMMON_KEYS = ["type", "description", "access"];
    TYPE_KEYS = {
      static: ["results"],
      apps: ["offer"],
      stickers: ["pack", "limit"],
      command: ["command"]
    };
    RESULT_KEYS = ["title", "description", "text", "format", "url", "button", "thumbnail"];
    LATER_TYPES = {
      model: "model answers are deferred (docs/design/inline-mode.md, section 6)"
    };
    __name(parseInlineConfig, "parseInlineConfig");
    __name(checkInlineMenu, "checkInlineMenu");
    __name(parseHandler, "parseHandler");
    __name(parseResult, "parseResult");
    __name(parseAccess2, "parseAccess");
    __name(parseCache, "parseCache");
    __name(flag, "flag");
    __name(text, "text");
    __name(linkUrl, "linkUrl");
    __name(expectMap, "expectMap");
    __name(rejectUnknown, "rejectUnknown");
  }
});

// src/shared/join-source.ts
var JOIN_SOURCE_KINDS, OWNER_INVITED, WELCOME_SOURCE_KEYS;
var init_join_source = __esm({
  "src/shared/join-source.ts"() {
    "use strict";
    JOIN_SOURCE_KINDS = [
      "added",
      "link",
      "request",
      "folder",
      "direct"
    ];
    OWNER_INVITED = "owner-invited";
    WELCOME_SOURCE_KEYS = [
      ...JOIN_SOURCE_KINDS,
      OWNER_INVITED
    ];
  }
});

// src/shared/one-shot-links.ts
var MINUTE_MS, HOUR_MS, DAY_MS2, DEFAULT_UPLOAD_MAX_BYTES, MAX_UPLOAD_MAX_BYTES, DEFAULT_KEEP_UPLOADS_MS, MIN_LINK_EXPIRY_MS, MAX_LINK_EXPIRY_MS, LINK_RECORD_GRACE_MS, SECRET_MAX_BYTES, DEFAULT_SECRET_EXPIRY_MS;
var init_one_shot_links = __esm({
  "src/shared/one-shot-links.ts"() {
    "use strict";
    MINUTE_MS = 6e4;
    HOUR_MS = 60 * MINUTE_MS;
    DAY_MS2 = 24 * HOUR_MS;
    DEFAULT_UPLOAD_MAX_BYTES = 2 * 1024 ** 3;
    MAX_UPLOAD_MAX_BYTES = 20 * 1024 ** 3;
    DEFAULT_KEEP_UPLOADS_MS = 14 * DAY_MS2;
    MIN_LINK_EXPIRY_MS = 5 * MINUTE_MS;
    MAX_LINK_EXPIRY_MS = 7 * DAY_MS2;
    LINK_RECORD_GRACE_MS = 7 * DAY_MS2;
    SECRET_MAX_BYTES = 64 * 1024;
    DEFAULT_SECRET_EXPIRY_MS = 30 * MINUTE_MS;
  }
});

// src/shared/reactions.ts
function isReactionEmoji(emoji) {
  return REACTION_EMOJI.includes(emoji);
}
var REACTION_EMOJI;
var init_reactions = __esm({
  "src/shared/reactions.ts"() {
    "use strict";
    REACTION_EMOJI = [
      "\u{1F44D}",
      "\u{1F44E}",
      "\u2764",
      "\u{1F525}",
      "\u{1F970}",
      "\u{1F44F}",
      "\u{1F601}",
      "\u{1F914}",
      "\u{1F92F}",
      "\u{1F631}",
      "\u{1F92C}",
      "\u{1F622}",
      "\u{1F389}",
      "\u{1F929}",
      "\u{1F92E}",
      "\u{1F4A9}",
      "\u{1F64F}",
      "\u{1F44C}",
      "\u{1F54A}",
      "\u{1F921}",
      "\u{1F971}",
      "\u{1F974}",
      "\u{1F60D}",
      "\u{1F433}",
      "\u2764\u200D\u{1F525}",
      "\u{1F31A}",
      "\u{1F32D}",
      "\u{1F4AF}",
      "\u{1F923}",
      "\u26A1",
      "\u{1F34C}",
      "\u{1F3C6}",
      "\u{1F494}",
      "\u{1F928}",
      "\u{1F610}",
      "\u{1F353}",
      "\u{1F37E}",
      "\u{1F48B}",
      "\u{1F595}",
      "\u{1F608}",
      "\u{1F634}",
      "\u{1F62D}",
      "\u{1F913}",
      "\u{1F47B}",
      "\u{1F468}\u200D\u{1F4BB}",
      "\u{1F440}",
      "\u{1F383}",
      "\u{1F648}",
      "\u{1F607}",
      "\u{1F628}",
      "\u{1F91D}",
      "\u270D",
      "\u{1F917}",
      "\u{1FAE1}",
      "\u{1F385}",
      "\u{1F384}",
      "\u2603",
      "\u{1F485}",
      "\u{1F92A}",
      "\u{1F5FF}",
      "\u{1F192}",
      "\u{1F498}",
      "\u{1F649}",
      "\u{1F984}",
      "\u{1F618}",
      "\u{1F48A}",
      "\u{1F64A}",
      "\u{1F60E}",
      "\u{1F47E}",
      "\u{1F937}\u200D\u2642",
      "\u{1F937}",
      "\u{1F937}\u200D\u2640",
      "\u{1F621}"
    ];
    __name(isReactionEmoji, "isReactionEmoji");
  }
});

// src/shared/paths.ts
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path2 from "node:path";
function runtimeDir(env = process.env) {
  if (env.XDG_RUNTIME_DIR) {
    return path2.join(env.XDG_RUNTIME_DIR, "teleclaude");
  }
  const uid = process.getuid?.() ?? "user";
  return path2.join(tmpdir(), `teleclaude-${uid}`);
}
function botPaths(bot, dir = runtimeDir()) {
  let socket = path2.join(dir, `${bot}.sock`);
  if (Buffer.byteLength(socket) > MAX_SOCKET_PATH) {
    const digest = createHash("sha256").update(bot).digest("hex").slice(0, 16);
    socket = path2.join(dir, `${digest}.sock`);
  }
  return {
    socket,
    lock: path2.join(dir, `${bot}.lock`),
    log: path2.join(dir, `${bot}.log`)
  };
}
async function ensureRuntimeDir(dir = runtimeDir()) {
  await mkdir(dir, { recursive: true, mode: 448 });
  const info = await lstat(dir);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`${dir} is not a directory`);
  }
  const uid = process.getuid?.();
  if (uid !== void 0 && info.uid !== uid) {
    throw new Error(`${dir} belongs to another user`);
  }
  if ((info.mode & 63) !== 0) {
    await chmod(dir, 448);
  }
  return dir;
}
var MAX_SOCKET_PATH;
var init_paths = __esm({
  "src/shared/paths.ts"() {
    "use strict";
    MAX_SOCKET_PATH = 100;
    __name(runtimeDir, "runtimeDir");
    __name(botPaths, "botPaths");
    __name(ensureRuntimeDir, "ensureRuntimeDir");
  }
});

// src/shared/sandboxes.ts
function isMap4(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function map(value, where, help) {
  if (!isMap4(value)) {
    help.fail(`${where} must be a mapping`);
  }
  return value;
}
function known(value, keys, where, help) {
  if (Object.hasOwn(value, "github-app") && !keys.includes("github-app")) {
    help.fail(`${where}: ${SANDBOX_GITHUB_APP_MOVED}`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) {
      help.fail(`${where}: unknown key ${key} (known: ${keys.join(", ")})`);
    }
  }
}
function list2(value, where, help) {
  if (value === void 0 || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    help.fail(`${where} must be a list`);
  }
  return value;
}
function text2(value, where, help, pattern) {
  if (value === void 0 || value === null) {
    return void 0;
  }
  if (typeof value !== "string" || value.trim() === "") {
    help.fail(`${where} must be text`);
  }
  const trimmed = value.trim();
  if (pattern !== void 0 && !pattern.test(trimmed)) {
    help.fail(`${where}: "${trimmed}" is not valid`);
  }
  return trimmed;
}
function flag2(value, where, help) {
  if (value === void 0 || value === null) {
    return false;
  }
  if (typeof value !== "boolean") {
    help.fail(`${where} must be true or false`);
  }
  return value;
}
function repos(value, where, help) {
  return list2(value, where, help).map((item, index) => {
    const repo = text2(item, `${where}[${index}]`, help, REPO);
    if (repo === void 0) {
      help.fail(`${where}[${index}] must be a repository, owner/name`);
    }
    return repo;
  });
}
function roles(value, where, help) {
  const given = list2(value, where, help).map((item, index) => {
    const role = text2(item, `${where}[${index}]`, help, ROLE_NAME_PATTERN);
    if (role === void 0) {
      help.fail(`${where}[${index}] must name a role`);
    }
    if (role === "generic") {
      help.fail(`${where}[${index}]: generic means no role; leave it out`);
    }
    if (role === "front-desk") {
      help.fail(
        `${where}[${index}]: a sandbox holds the front desk only on a profile with front-desk: true`
      );
    }
    const problem = help.roleProblem(role);
    if (problem !== void 0) {
      help.fail(`${where}[${index}]: ${problem}`);
    }
    return role;
  });
  return [...new Set(given)];
}
function chatId(value, where, help) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value === 0) {
    help.fail(`${where} must be a chat id (a group's is negative)`);
  }
  return value;
}
function parseModels(value, where, help) {
  const filter = map(value, where, help);
  known(filter, ["allow", "deny"], where, help);
  const patterns = /* @__PURE__ */ __name((key) => filter[key] === void 0 || filter[key] === null ? void 0 : list2(filter[key], `${where}.${key}`, help).map((item, index) => {
    const pattern = text2(item, `${where}.${key}[${index}]`, help, MODEL_PATTERN);
    if (pattern === void 0) {
      help.fail(`${where}.${key}[${index}] must be a model pattern`);
    }
    return pattern;
  }), "patterns");
  const allow = patterns("allow");
  const deny = patterns("deny");
  return { ...allow !== void 0 && { allow }, ...deny !== void 0 && { deny } };
}
function parseDigest(value, where, help) {
  const digest = map(value, where, help);
  known(digest, ["at", "to", "max-age", "max-turns"], where, help);
  const at = text2(digest.at, `${where}.at`, help, /^([01]\d|2[0-3]):[0-5]\d$/);
  if (digest.to !== void 0 && digest.to !== null && digest.to !== "dm") {
    help.fail(`${where}.to: a digest goes only to your topic of each session (dm)`);
  }
  const maxTurns = digest["max-turns"];
  if (maxTurns !== void 0 && maxTurns !== null && (typeof maxTurns !== "number" || !Number.isSafeInteger(maxTurns) || maxTurns < 1)) {
    help.fail(`${where}.max-turns must be a whole number from 1`);
  }
  return {
    ...at !== void 0 && { at },
    maxAgeMs: digest["max-age"] === void 0 || digest["max-age"] === null ? DIGEST_MAX_AGE_MS : help.duration(digest["max-age"], `${where}.max-age`),
    maxTurns: typeof maxTurns === "number" ? maxTurns : DIGEST_MAX_TURNS
  };
}
function parseApps(value, where, help) {
  const apps = map(value, where, help);
  known(apps, ["max", "max-size"], where, help);
  const max = apps.max;
  if (max !== void 0 && (typeof max !== "number" || !Number.isSafeInteger(max) || max < 0)) {
    help.fail(`${where}.max must be a whole number from 0`);
  }
  return {
    ...typeof max === "number" && { max },
    ...apps["max-size"] !== void 0 && {
      maxSize: help.size(apps["max-size"], `${where}.max-size`)
    }
  };
}
function parseProfile(name, value, where, help) {
  if (!PROFILE_NAME.test(name)) {
    help.fail(`${where}: profile names are lower-case letters, digits and -, from a letter`);
  }
  const profile = value === null ? {} : map(value, where, help);
  known(profile, PROFILE_KEYS, where, help);
  const per = profile.per ?? "creator";
  if (per !== "creator" && per !== "profile") {
    help.fail(`${where}.per must be creator or profile`);
  }
  const chats = list2(profile.chats, `${where}.chats`, help).map(
    (item, index) => chatId(item, `${where}.chats[${index}]`, help)
  );
  const talksTo = list2(profile["talks-to"], `${where}.talks-to`, help).map((item, index) => {
    const target = text2(item, `${where}.talks-to[${index}]`, help, PROFILE_NAME);
    if (target === void 0) {
      help.fail(`${where}.talks-to[${index}] must name a profile`);
    }
    return target;
  });
  const instructions = help.instructions(profile, where);
  const plan = text2(profile.plan, `${where}.plan`, help, PLAN_NAME);
  const model = text2(profile.model, `${where}.model`, help, MODEL_PATTERN);
  const frontDesk = flag2(profile["front-desk"], `${where}.front-desk`, help);
  const models = profile.models === void 0 || profile.models === null ? void 0 : parseModels(profile.models, `${where}.models`, help);
  if (models !== void 0 && model === void 0) {
    help.fail(`${where}: models needs model, the one its sessions start on`);
  }
  return {
    name,
    // The front desk is one session, whoever it serves.
    per: frontDesk ? "profile" : per,
    chats: [...new Set(chats)],
    ...instructions !== void 0 && { instructions },
    repos: repos(profile.repos, `${where}.repos`, help),
    ...profile.roles !== void 0 && profile.roles !== null && { roles: roles(profile.roles, `${where}.roles`, help) },
    talksTo: profile["talks-to"] === void 0 ? [name] : [...new Set(talksTo)],
    ownerTerminal: flag2(profile["owner-terminal"], `${where}.owner-terminal`, help),
    frontDesk,
    container: flag2(profile.container, `${where}.container`, help),
    ...plan !== void 0 && { plan },
    ...model !== void 0 && { model },
    ...models !== void 0 && { models },
    ...flag2(profile.brief, `${where}.brief`, help) && { brief: true },
    ...profile.digest !== void 0 && profile.digest !== null && { digest: parseDigest(profile.digest, `${where}.digest`, help) },
    ...profile.apps !== void 0 && profile.apps !== null && { apps: parseApps(profile.apps, `${where}.apps`, help) },
    ...profile.socket !== void 0 && profile.socket !== null && { socket: help.socket(profile.socket, `${where}.socket`) }
  };
}
function parseCreator(key, value, where, help) {
  const id = Number(key);
  if (!/^\d{1,15}$/.test(key) || !Number.isSafeInteger(id) || id <= 0) {
    help.fail(`${where}: creators are keyed by their Telegram user id`);
  }
  const creator = map(value, where, help);
  known(creator, CREATOR_KEYS, where, help);
  const name = text2(creator.name, `${where}.name`, help);
  if (name === void 0 || name.length > 64) {
    help.fail(`${where}.name is required: how sessions call them (at most 64 characters)`);
  }
  const sandbox = text2(creator.sandbox, `${where}.sandbox`, help);
  if (sandbox === void 0) {
    help.fail(`${where}.sandbox is required: the profile of their sandbox`);
  }
  const instructions = help.instructions(creator, where);
  return {
    id,
    name,
    sandbox,
    ...instructions !== void 0 && { instructions },
    repos: repos(creator.repos, `${where}.repos`, help),
    ...creator.roles !== void 0 && creator.roles !== null && { roles: roles(creator.roles, `${where}.roles`, help) }
  };
}
function parseSandboxes(creatorsValue, sandboxesValue, where, ownerId, help) {
  const noCreators = creatorsValue === void 0 || creatorsValue === null;
  const noProfiles = sandboxesValue === void 0 || sandboxesValue === null;
  if (noCreators && noProfiles) {
    return void 0;
  }
  const profiles = /* @__PURE__ */ new Map();
  if (!noProfiles) {
    for (const [name, value] of Object.entries(map(sandboxesValue, `${where}.sandboxes`, help))) {
      profiles.set(name, parseProfile(name, value, `${where}.sandboxes.${name}`, help));
    }
  }
  const creators = /* @__PURE__ */ new Map();
  if (!noCreators) {
    for (const [key, value] of Object.entries(map(creatorsValue, `${where}.creators`, help))) {
      const at = `${where}.creators.${key}`;
      const creator = parseCreator(key, value, at, help);
      const profile = profiles.get(creator.sandbox);
      if (profile === void 0) {
        help.fail(
          `${at}.sandbox: there is no sandbox profile ${creator.sandbox}` + (profiles.size === 0 ? " (sandboxes: names none)" : ` (${[...profiles.keys()].join(", ")})`)
        );
      }
      if (profile.frontDesk) {
        help.fail(`${at}.sandbox: ${profile.name} hosts the front desk, which serves no creators`);
      }
      if (creator.id === ownerId) {
        help.fail(
          `${at}: the owner needs no creator entry: their messages are instructions everywhere`
        );
      }
      creators.set(creator.id, creator);
    }
  }
  for (const profile of profiles.values()) {
    for (const target of profile.talksTo) {
      if (!profiles.has(target)) {
        help.fail(
          `${where}.sandboxes.${profile.name}.talks-to: there is no sandbox profile ${target}`
        );
      }
    }
  }
  const sockets = /* @__PURE__ */ new Map();
  for (const profile of profiles.values()) {
    if (profile.socket === void 0) {
      continue;
    }
    const other = sockets.get(profile.socket);
    if (other !== void 0) {
      help.fail(`${where}.sandboxes.${profile.name}.socket: ${other} uses that socket already`);
    }
    sockets.set(profile.socket, profile.name);
  }
  return { creators, profiles };
}
var DIGEST_MAX_AGE_MS, DIGEST_MAX_TURNS, PROFILE_NAME, REPO, ROLE_NAME_PATTERN, MODEL_PATTERN, PROFILE_KEYS, CREATOR_KEYS, SANDBOX_GITHUB_APP_MOVED;
var init_sandboxes = __esm({
  "src/shared/sandboxes.ts"() {
    "use strict";
    init_custody();
    init_paths();
    DIGEST_MAX_AGE_MS = 7 * 24 * 60 * 6e4;
    DIGEST_MAX_TURNS = 50;
    PROFILE_NAME = /^[a-z][a-z0-9-]{0,31}$/;
    REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
    ROLE_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
    MODEL_PATTERN = /^[A-Za-z0-9._:[\]*?-]{1,100}$/;
    PROFILE_KEYS = [
      "per",
      "chats",
      "instructions",
      "instructions-file",
      "repos",
      "roles",
      "talks-to",
      "owner-terminal",
      "front-desk",
      "container",
      "plan",
      "model",
      "models",
      "brief",
      "digest",
      "apps",
      "socket"
    ];
    CREATOR_KEYS = ["name", "sandbox", "instructions", "instructions-file", "repos", "roles"];
    SANDBOX_GITHUB_APP_MOVED = "github-app is no longer set on sandbox profiles or creators: bind the App to a role (roles.<role>.github-app) and give the role here with roles: [<role>]";
    __name(isMap4, "isMap");
    __name(map, "map");
    __name(known, "known");
    __name(list2, "list");
    __name(text2, "text");
    __name(flag2, "flag");
    __name(repos, "repos");
    __name(roles, "roles");
    __name(chatId, "chatId");
    __name(parseModels, "parseModels");
    __name(parseDigest, "parseDigest");
    __name(parseApps, "parseApps");
    __name(parseProfile, "parseProfile");
    __name(parseCreator, "parseCreator");
    __name(parseSandboxes, "parseSandboxes");
  }
});

// src/shared/schedule.ts
function numberOf(text3, field) {
  const named = field.names?.indexOf(text3.toLowerCase()) ?? -1;
  const value = named >= 0 ? named + field.min : /^\d{1,2}$/.test(text3) ? Number(text3) : Number.NaN;
  if (!(value >= field.min && value <= field.max)) {
    throw new ScheduleError(
      `the ${field.name} field takes ${field.min} to ${field.max}, not "${text3}"`
    );
  }
  return value;
}
function parseField(text3, field) {
  const values = /* @__PURE__ */ new Set();
  for (const part of text3.split(",")) {
    const [range, step, ...extra] = part.split("/");
    if (range === void 0 || range === "" || extra.length > 0) {
      throw new ScheduleError(`the ${field.name} field can't be read: "${text3}"`);
    }
    const every = step === void 0 ? 1 : /^\d{1,2}$/.test(step) ? Number(step) : 0;
    if (every < 1) {
      throw new ScheduleError(`the ${field.name} field's step must be 1 or more, not "${step}"`);
    }
    let from;
    let to;
    if (range === "*") {
      from = field.min;
      to = field.max;
    } else {
      const [first, last, ...more] = range.split("-");
      if (more.length > 0) {
        throw new ScheduleError(`the ${field.name} field can't be read: "${text3}"`);
      }
      from = numberOf(first, field);
      to = last !== void 0 ? numberOf(last, field) : step !== void 0 ? field.max : from;
      if (to < from) {
        throw new ScheduleError(`the ${field.name} field's range goes backwards: "${range}"`);
      }
    }
    for (let value = from; value <= to; value += every) {
      values.add(value);
    }
  }
  return values;
}
function parseSchedule(text3, timezone) {
  const fields = text3.trim().split(/\s+/);
  if (fields.length !== FIELDS.length) {
    throw new ScheduleError(
      `"${text3}" must have five fields: minute, hour, day of the month, month, day of the week`
    );
  }
  if (timezone !== void 0) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    } catch {
      throw new ScheduleError(`"${timezone}" is not a time zone such as Europe/Paris or UTC`);
    }
  }
  const [minutes, hours, days, months, weekdays] = fields.map(
    (field, index) => parseField(field, FIELDS[index])
  );
  if (weekdays.delete(7)) {
    weekdays.add(0);
  }
  const anyDay = fields[2]?.startsWith("*") === true;
  const anyWeekday = fields[4]?.startsWith("*") === true;
  if (anyWeekday) {
    const first = Math.min(...days);
    if ([...months].every((month) => MONTH_DAYS[month - 1] < first)) {
      throw new ScheduleError(`"${text3}" names a day that never comes`);
    }
  }
  return {
    text: fields.join(" "),
    ...timezone !== void 0 && { timezone },
    minutes,
    hours,
    days,
    months,
    weekdays,
    eitherDay: !anyDay && !anyWeekday
  };
}
var ScheduleError, MONTHS, WEEKDAYS, MONTH_DAYS, FIELDS, DAY_MINUTES;
var init_schedule = __esm({
  "src/shared/schedule.ts"() {
    "use strict";
    ScheduleError = class extends Error {
      static {
        __name(this, "ScheduleError");
      }
    };
    MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    FIELDS = [
      { name: "minute", min: 0, max: 59 },
      { name: "hour", min: 0, max: 23 },
      { name: "day of the month", min: 1, max: 31 },
      { name: "month", min: 1, max: 12, names: MONTHS },
      // 7 is Sunday too.
      { name: "day of the week", min: 0, max: 7, names: WEEKDAYS }
    ];
    __name(numberOf, "numberOf");
    __name(parseField, "parseField");
    __name(parseSchedule, "parseSchedule");
    DAY_MINUTES = 24 * 60;
  }
});

// src/shared/secretary.ts
var DEFAULT_SECRETARY_ROLE, DEFAULT_SECRETARY_REFUSAL, BUSINESS_REPLY_WINDOW_MS;
var init_secretary = __esm({
  "src/shared/secretary.ts"() {
    "use strict";
    DEFAULT_SECRETARY_ROLE = "secretary";
    DEFAULT_SECRETARY_REFUSAL = "Hello! This bot is a personal assistant for its owner's own account and can't work for other accounts. Please disconnect it in Settings > Chat Automation (Telegram Business). Thank you!";
    BUSINESS_REPLY_WINDOW_MS = 24 * 60 * 60 * 1e3;
  }
});

// src/shared/session-filter.ts
function parseFilter(value, where) {
  const parts = [];
  const add = /* @__PURE__ */ __name((text3, at) => {
    if (typeof text3 !== "string") {
      throw new Error(`${at} must be conditions such as os=darwin or capability=xcode`);
    }
    parts.push(...text3.split(","));
  }, "add");
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      add(item, `${where}[${index}]`);
    }
  } else {
    add(value, where);
  }
  const conditions = [];
  for (const raw of parts) {
    const part = raw.trim();
    if (part === "") {
      continue;
    }
    const equals = part.indexOf("=");
    if (equals <= 0) {
      throw new Error(`${where}: "${part}" is not a condition (key=value, such as os=darwin)`);
    }
    const key = part.slice(0, equals).trim().toLowerCase();
    if (!FILTER_KEYS.includes(key)) {
      throw new Error(`${where}: "${key}" is not a key (${FILTER_KEYS.join(", ")})`);
    }
    const values = part.slice(equals + 1).split("|").map((item) => item.trim().toLowerCase());
    for (const item of values) {
      if (!VALUE.test(item)) {
        throw new Error(
          `${where}: "${part}" needs a value after = (no spaces; alternatives separated by |)`
        );
      }
    }
    conditions.push({ key, values: [...new Set(values)] });
  }
  if (conditions.length === 0) {
    throw new Error(`${where} names no condition (such as os=darwin or capability=xcode)`);
  }
  if (conditions.length > MAX_CONDITIONS) {
    throw new Error(`${where}: at most ${MAX_CONDITIONS} conditions`);
  }
  return conditions;
}
var FILTER_KEYS, VALUE, MAX_CONDITIONS;
var init_session_filter = __esm({
  "src/shared/session-filter.ts"() {
    "use strict";
    FILTER_KEYS = [
      "os",
      "arch",
      "harness",
      "mode",
      "service",
      "model",
      "capability"
    ];
    VALUE = /^[^\s=,|]{1,64}$/;
    MAX_CONDITIONS = 16;
    __name(parseFilter, "parseFilter");
  }
});

// src/shared/share.ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";
function globMatches(pattern, value, flags = "") {
  const source = pattern.split("*").map((part) => part.replace(/[.\-\\^$+?()[\]{}|]/g, "\\$&")).join(".*");
  return new RegExp(`^${source}$`, flags).test(value);
}
function coveredByUsers(entry, users) {
  const at = entry.indexOf("@");
  const user = at < 0 ? entry : entry.slice(0, at);
  const host = at < 0 ? void 0 : entry.slice(at + 1);
  return users.some((candidate) => {
    const cut = candidate.indexOf("@");
    const userPattern = cut < 0 ? candidate : candidate.slice(0, cut);
    const hostPattern = cut < 0 ? "*" : candidate.slice(cut + 1);
    if (!globMatches(userPattern, user)) {
      return false;
    }
    return hostPattern === "*" || host !== void 0 && globMatches(hostPattern, host, "i");
  });
}
var run, SHARE_ENTRY, DEFAULT_RELAY_COMMAND, SSH_DESTINATION;
var init_share = __esm({
  "src/shared/share.ts"() {
    "use strict";
    run = promisify(execFile);
    SHARE_ENTRY = /^[A-Za-z0-9_*][A-Za-z0-9_.*-]{0,63}(?:@[A-Za-z0-9*][A-Za-z0-9.*-]{0,252})?$/;
    __name(globMatches, "globMatches");
    __name(coveredByUsers, "coveredByUsers");
    DEFAULT_RELAY_COMMAND = "~/.local/bin/teleclaude";
    SSH_DESTINATION = /^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9_][A-Za-z0-9_.:-]*$/;
  }
});

// src/shared/tags.ts
function normalizeTag(value) {
  const tag = (value.startsWith("#") ? value.slice(1) : value).toLowerCase();
  return TAG.test(tag) ? tag : void 0;
}
var TAG_ROUTES, TAG_FROM, MOVED_NOTES, TAG;
var init_tags = __esm({
  "src/shared/tags.ts"() {
    "use strict";
    TAG_ROUTES = ["agent", "delegate", "triage"];
    TAG_FROM = ["allowed", "all"];
    MOVED_NOTES = ["ephemeral", "public", "none"];
    TAG = /^[\p{L}\p{N}_]{1,64}$/u;
    __name(normalizeTag, "normalizeTag");
  }
});

// src/shared/topic-watch.ts
var TOPIC_EVENTS;
var init_topic_watch = __esm({
  "src/shared/topic-watch.ts"() {
    "use strict";
    TOPIC_EVENTS = ["message", "topic-closed", "topic-reopened", "topic-renamed"];
  }
});

// src/shared/watch.ts
function isPolled(watch2) {
  return watch2.source !== "webhook";
}
function watchesReleases(watch2) {
  return watch2.events.includes("release-published");
}
function watchesItems(watch2) {
  return watch2.events.some((name) => name !== "release-published");
}
function githubRequestsPerHour(config) {
  const perPoll = config.repos.filter(isPolled).reduce(
    (sum, watch2) => sum + (watchesItems(watch2) ? 1 : 0) + (watchesReleases(watch2) ? 1 : 0),
    0
  );
  return perPoll * (36e5 / config.intervalMs);
}
var GITHUB_EVENTS, DEFAULT_GITHUB_EVENTS, DEFAULT_WATCH_INTERVAL_MS, MIN_WATCH_INTERVAL_MS, GITHUB_ANONYMOUS_LIMIT_PER_HOUR, DEFAULT_GITHUB_BUDGET_PER_HOUR, MAX_QUEUED_WATCH_EVENTS, MAX_WATCHED_EVENT_LENGTH, WATCH_PLACEHOLDERS, DEFAULT_WATCH_TEXT;
var init_watch = __esm({
  "src/shared/watch.ts"() {
    "use strict";
    init_ndjson();
    GITHUB_EVENTS = [
      "issue-opened",
      "issue-closed",
      "issue-reopened",
      "pr-opened",
      "pr-closed",
      "pr-merged",
      "pr-reopened",
      "pr-ready-for-review",
      "release-published"
    ];
    DEFAULT_GITHUB_EVENTS = GITHUB_EVENTS.filter(
      (name) => name !== "release-published"
    );
    DEFAULT_WATCH_INTERVAL_MS = 5 * 60 * 1e3;
    MIN_WATCH_INTERVAL_MS = 60 * 1e3;
    GITHUB_ANONYMOUS_LIMIT_PER_HOUR = 60;
    DEFAULT_GITHUB_BUDGET_PER_HOUR = 50;
    MAX_QUEUED_WATCH_EVENTS = 100;
    MAX_WATCHED_EVENT_LENGTH = Math.floor(
      DEFAULT_MAX_LINE_LENGTH / (MAX_QUEUED_WATCH_EVENTS + 1)
    );
    __name(isPolled, "isPolled");
    __name(watchesReleases, "watchesReleases");
    __name(watchesItems, "watchesItems");
    __name(githubRequestsPerHour, "githubRequestsPerHour");
    WATCH_PLACEHOLDERS = [
      "icon",
      "repo",
      "number",
      "kind",
      "action",
      "title",
      "author",
      "state",
      "reason",
      "labels",
      "url",
      "tag"
    ];
    DEFAULT_WATCH_TEXT = "{icon} {repo}#{number} {kind} {action}: {title} ({author})\n{url}";
  }
});

// src/shared/webhooks.ts
var LOOPBACK_HOSTS, MAX_WEBHOOK_BODY_BYTES;
var init_webhooks = __esm({
  "src/shared/webhooks.ts"() {
    "use strict";
    LOOPBACK_HOSTS = ["127.0.0.1", "::1", "localhost"];
    MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;
  }
});

// src/shared/welcome.ts
function unknownPlaceholders(template, known2 = WELCOME_PLACEHOLDERS) {
  const unknown = /* @__PURE__ */ new Set();
  for (const match of template.matchAll(PLACEHOLDER)) {
    const name = match[1];
    if (!known2.includes(name)) {
      unknown.add(name);
    }
  }
  return [...unknown];
}
var WELCOME_LEVELS, WELCOME_ROUTES, DEFAULT_WELCOME_MAX_PER_MINUTE, MAX_WELCOME_RETENTION_MS, WELCOME_PLACEHOLDERS, PLACEHOLDER;
var init_welcome = __esm({
  "src/shared/welcome.ts"() {
    "use strict";
    init_format();
    WELCOME_LEVELS = ["owner", "allowed", "stranger"];
    WELCOME_ROUTES = [
      "deterministic",
      "triage",
      "delegate",
      "agent"
    ];
    DEFAULT_WELCOME_MAX_PER_MINUTE = 5;
    MAX_WELCOME_RETENTION_MS = 48 * 60 * 60 * 1e3;
    WELCOME_PLACEHOLDERS = [
      "name",
      "first_name",
      "last_name",
      "username",
      "group",
      "added_by",
      "link_name"
    ];
    PLACEHOLDER = /\{(\w+)\}/g;
    __name(unknownPlaceholders, "unknownPlaceholders");
  }
});

// src/shared/widgets.ts
function isWidgetType(value) {
  return typeof value === "string" && WIDGET_TYPE.test(value);
}
function parseHandlerConfig(record, where, fallback, readInstructions) {
  if (record.handler !== void 0) {
    const route = typeof record.handler === "string" ? OLD_HANDLERS[record.handler] : void 0;
    throw new WidgetError(
      route !== void 0 ? `${where}: handler: ${record.handler} is now route: ${route}` : `${where}: handler: is now route: (${WIDGET_ROUTES.join(", ")})`
    );
  }
  checkUnknownKeys(record, HANDLER_KEYS, where, (message) => new WidgetError(message));
  let spec;
  try {
    spec = parseLooseRouteSpec(record, where, {
      allowed: WIDGET_ROUTES,
      default: fallback,
      refused: { deterministic: "a widget's requests need an answer made for them" },
      readInstructions
    });
  } catch (error) {
    if (error instanceof RouteError) {
      throw new WidgetError(error.message);
    }
    throw error;
  }
  return {
    route: spec.route,
    ...spec.triage !== void 0 && { triage: spec.triage },
    ...spec.delegate !== void 0 && { delegate: spec.delegate },
    ...routeNames(spec)
  };
}
function isMap5(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function parseWidgetsConfig(value, where, readInstructions = noInstructionFiles) {
  if (!isMap5(value)) {
    throw new WidgetError(`${where} must be a map (default, types)`);
  }
  const old = Object.keys(value).find((key) => ["handler", "model", "instructions"].includes(key));
  if (old !== void 0) {
    throw new WidgetError(
      `${where}.${old}: the default handler's settings go under default: (with route: instead of handler:)`
    );
  }
  checkUnknownKeys(value, ["default", "types"], where, (message) => new WidgetError(message));
  let base = DEFAULT_WIDGETS_CONFIG.default;
  if (value.default !== void 0) {
    if (!isMap5(value.default)) {
      throw new WidgetError(`${where}.default must be a map (route, triage, delegate, ...)`);
    }
    base = parseHandlerConfig(value.default, `${where}.default`, "agent", readInstructions);
  }
  const types = {};
  if (value.types !== void 0) {
    if (!isMap5(value.types)) {
      throw new WidgetError(`${where}.types must be a map of widget types`);
    }
    for (const [type, entry] of Object.entries(value.types)) {
      const at = `${where}.types.${type}`;
      if (!isWidgetType(type)) {
        throw new WidgetError(
          `${at}: a widget type is 1-64 letters, digits, '-', '_' or '.', starting with a letter or digit`
        );
      }
      if (!isMap5(entry)) {
        throw new WidgetError(`${at} must be a map (route, triage, delegate, ...)`);
      }
      if (entry.route === void 0 && entry.handler === void 0 && entry.session === void 0) {
        throw new WidgetError(`${at}.route is required (${WIDGET_ROUTES.join(", ")})`);
      }
      types[type] = parseHandlerConfig(entry, at, base.route, readInstructions);
    }
  }
  return { default: base, types };
}
var WIDGET_ROUTES, DEFAULT_WIDGETS_CONFIG, WIDGET_TYPE, WidgetError, HANDLER_KEYS, OLD_HANDLERS, noInstructionFiles;
var init_widgets = __esm({
  "src/shared/widgets.ts"() {
    "use strict";
    init_routes();
    init_unknown_keys();
    WIDGET_ROUTES = ["agent", "triage", "delegate"];
    DEFAULT_WIDGETS_CONFIG = {
      default: { route: "agent" },
      types: {}
    };
    WIDGET_TYPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
    __name(isWidgetType, "isWidgetType");
    WidgetError = class extends Error {
      static {
        __name(this, "WidgetError");
      }
      name = "WidgetError";
    };
    HANDLER_KEYS = ROUTE_SPEC_KEYS;
    OLD_HANDLERS = {
      session: "agent",
      off: "agent",
      agent: "delegate",
      triage: "triage"
    };
    __name(parseHandlerConfig, "parseHandlerConfig");
    __name(isMap5, "isMap");
    noInstructionFiles = /* @__PURE__ */ __name((_value, where) => {
      throw new WidgetError(`${where}: instruction files need a config file to resolve them against`);
    }, "noInstructionFiles");
    __name(parseWidgetsConfig, "parseWidgetsConfig");
  }
});

// src/shared/config.ts
import { readFileSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path3 from "node:path";
import { inspect } from "node:util";
function canonicalBotName(environment, name) {
  return environment === "test" ? `test:${name}` : name;
}
function botFileKey(environment, name) {
  return environment === "test" ? `test.${name}` : name;
}
function parseDuration(value, where = "duration") {
  const match = typeof value === "string" ? /^\s*(\d+)\s*([hdwmy])\s*$/i.exec(value) : null;
  const amount = Number(match?.[1]);
  const unit = DURATION_UNITS[match?.[2]?.toLowerCase() ?? ""];
  if (unit === void 0 || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new ConfigError(`${where} must be a duration such as 12h, 1d, 1w, 2m (months) or 1y`);
  }
  return amount * unit;
}
function parseLazyBackfill(value, where) {
  if (value === false || value === "off") {
    return { on: false };
  }
  if (value === "full") {
    return { on: true };
  }
  if (typeof value === "string" && /^\s*\d+\s*[hdwmy]\s*$/i.test(value)) {
    return { on: true, spanMs: parseDuration(value, where) };
  }
  throw new ConfigError(`${where} must be off, full, or a span such as 3m or 1y`);
}
function parseBotEnvoy(value, where) {
  if (value === void 0 || value === null) {
    return void 0;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be a mapping (account: <name>)`);
  }
  const entry = value;
  rejectUnknownKeys(entry, ["account", "lazy-backfill"], where);
  const account = entry.account;
  if (typeof account !== "string" || !ACCOUNT_NAME.test(account)) {
    throw new ConfigError(
      `${where}.account must name an account of envoy.yaml (letters, digits, _ and -, at most 64)`
    );
  }
  const lazy = entry["lazy-backfill"];
  return {
    account,
    ...lazy !== void 0 && lazy !== null && { lazyBackfill: parseLazyBackfill(lazy, `${where}.lazy-backfill`) }
  };
}
function parsePinnedRetention(value, where) {
  if (value === void 0 || value === "forever") {
    return void 0;
  }
  return parseDuration(value, where);
}
function parsePinsFrom(value, where) {
  if (value === void 0) {
    return "allowed";
  }
  if (typeof value !== "string" || !PINS_FROM.includes(value)) {
    throw new ConfigError(`${where} must be one of ${PINS_FROM.join(", ")}`);
  }
  return value;
}
function parseKeepReaction(value, where) {
  if (value === void 0 || value === false || value === "off") {
    return void 0;
  }
  if (value === true) {
    return DEFAULT_KEEP_REACTION;
  }
  const emoji = typeof value === "string" ? value.trim().replaceAll("\uFE0F", "") : "";
  if (!isReactionEmoji(emoji) && !/^custom:\d+$/.test(emoji)) {
    throw new ConfigError(
      `${where} must be one of Telegram's reaction emoji (such as "${DEFAULT_KEEP_REACTION}"; \u{1F4CC} is not one), custom:<id> for a custom emoji, true or off`
    );
  }
  return emoji;
}
function parseWidgets(value, where, baseDir) {
  try {
    return parseWidgetsConfig(value, where, (file, at) => readInstructionsFile(file, at, baseDir));
  } catch (error) {
    if (error instanceof WidgetError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
}
function parseInterval(value, where) {
  let seconds;
  if (typeof value === "number" && Number.isFinite(value)) {
    seconds = value;
  } else if (typeof value === "string") {
    const match = /^\s*(\d+)\s*(s|sec|min)?\s*$/i.exec(value);
    if (match !== null) {
      seconds = Number(match[1]) * ((match[2] ?? "s").toLowerCase() === "min" ? 60 : 1);
    }
  }
  if (seconds === void 0 || seconds < 5 || seconds > 3600) {
    throw new ConfigError(`${where} must be an interval from 5s to 60min, such as 30s or 2min`);
  }
  return Math.round(seconds * 1e3);
}
function parseSize(value, where) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 64 * 1024) {
    return value;
  }
  const match = typeof value === "string" ? /^\s*(\d+)\s*(KiB|MiB|GiB|K|M|G)?\s*$/i.exec(value) : null;
  if (match !== null) {
    const unit = (match[2] ?? "").toLowerCase().charAt(0);
    const factor = unit === "k" ? 1024 : unit === "m" ? 1024 ** 2 : unit === "g" ? 1024 ** 3 : 1;
    const bytes = Number(match[1]) * factor;
    if (bytes >= 64 * 1024) {
      return bytes;
    }
  }
  throw new ConfigError(`${where} must be a size of at least 64KiB, such as 5MiB`);
}
function parseTelemetry(value, base, where) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(
    map2,
    [
      "dir",
      "log-level",
      "include-names",
      "include-user-ids",
      "log-max-size",
      "log-files",
      "metrics",
      "metrics-interval",
      "traces"
    ],
    where
  );
  const out2 = { ...base };
  if (map2.dir !== void 0) {
    if (typeof map2.dir !== "string" || map2.dir.trim() === "") {
      throw new ConfigError(`${where}.dir must be a folder path`);
    }
    const dir = expandHome(map2.dir.trim());
    if (!path3.isAbsolute(dir)) {
      throw new ConfigError(`${where}.dir must be absolute (or start with ~/)`);
    }
    out2.dir = dir;
  }
  if (map2["log-level"] !== void 0) {
    if (typeof map2["log-level"] !== "string" || !LOG_LEVELS.includes(map2["log-level"])) {
      throw new ConfigError(`${where}.log-level must be one of ${LOG_LEVELS.join(", ")}`);
    }
    out2.logLevel = map2["log-level"];
  }
  if (map2["include-names"] !== void 0) {
    if (typeof map2["include-names"] !== "boolean") {
      throw new ConfigError(`${where}.include-names must be true or false`);
    }
    out2.includeNames = map2["include-names"];
  }
  if (map2["include-user-ids"] !== void 0) {
    if (typeof map2["include-user-ids"] !== "boolean") {
      throw new ConfigError(`${where}.include-user-ids must be true or false`);
    }
    out2.includeUserIds = map2["include-user-ids"];
  }
  if (map2["log-max-size"] !== void 0) {
    out2.logMaxBytes = parseSize(map2["log-max-size"], `${where}.log-max-size`);
  }
  if (map2["log-files"] !== void 0) {
    const files = map2["log-files"];
    if (typeof files !== "number" || !Number.isSafeInteger(files) || files < 0 || files > 20) {
      throw new ConfigError(`${where}.log-files must be a whole number from 0 to 20`);
    }
    out2.logFiles = files;
  }
  for (const key of ["metrics", "traces"]) {
    if (map2[key] !== void 0) {
      if (typeof map2[key] !== "boolean") {
        throw new ConfigError(`${where}.${key} must be true or false`);
      }
      out2[key] = map2[key];
    }
  }
  if (map2["metrics-interval"] !== void 0) {
    out2.metricsIntervalMs = parseInterval(map2["metrics-interval"], `${where}.metrics-interval`);
  }
  return out2;
}
function parseConfirm(value, where) {
  if (typeof value !== "string" || !CONFIRM_POLICIES.includes(value)) {
    throw new ConfigError(`${where} must be one of ${CONFIRM_POLICIES.join(", ")}`);
  }
  return value;
}
function parseDmTopics(value, where) {
  if (value === void 0 || value === true) {
    return true;
  }
  if (value === false) {
    return false;
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const entries = Object.entries(value);
    for (const [key, item] of entries) {
      if (key !== "status") {
        throw new ConfigError(`${where}: dm-topics has an unknown key: ${key}`);
      }
      if (typeof item !== "boolean") {
        throw new ConfigError(`${where}: dm-topics.status must be true or false`);
      }
    }
    return value.status === false ? { status: false } : true;
  }
  throw new ConfigError(`${where}: dm-topics must be true, false or a map (status: false)`);
}
function parseCommandWhere(value, at) {
  const kinds = Array.isArray(value) ? value : [value];
  if (kinds.length === 0 || !kinds.every((kind) => kind === "private" || kind === "groups" || kind === "all")) {
    throw new ConfigError(
      `${at} must be private, groups, all, or a list of them (such as [private, groups])`
    );
  }
  if (kinds.includes("all") || kinds.includes("private") && kinds.includes("groups")) {
    return "all";
  }
  return kinds[0];
}
function parseBotCustody(value, where) {
  if (value === void 0 || value === null) {
    return void 0;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be a mapping (plans: [...])`);
  }
  const entry = value;
  rejectUnknownKeys(entry, ["plans"], where);
  const plans = entry.plans ?? [];
  if (!Array.isArray(plans)) {
    throw new ConfigError(`${where}.plans must be a list of plan names`);
  }
  const names = [];
  for (const plan of plans) {
    if (typeof plan !== "string" || !PLAN_NAME.test(plan)) {
      throw new ConfigError(
        `${where}.plans: ${JSON.stringify(plan)} is not a plan name (letters, digits, _ and -, at most 64)`
      );
    }
    if (!names.includes(plan)) {
      names.push(plan);
    }
  }
  return { plans: names };
}
function isReservedCommand(name) {
  return RESERVED_COMMANDS.includes(name);
}
function defaultConfigPath(env = process.env) {
  if (env.TELECLAUDE_CONFIG) {
    return env.TELECLAUDE_CONFIG;
  }
  const base = env.XDG_CONFIG_HOME || path3.join(homedir(), ".config");
  return path3.join(base, "teleclaude", "config.yaml");
}
function managedBotsPath(configFile = defaultConfigPath()) {
  return path3.join(path3.dirname(configFile), "managed-bots.yaml");
}
async function readPrivate(file, optional) {
  try {
    const info = await stat(file);
    if (process.platform !== "win32" && (info.mode & 63) !== 0) {
      throw new ConfigError(
        `${file} is accessible by other users; restrict it with: chmod 600 ${file}`
      );
    }
    return await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof ConfigError) {
      throw error;
    }
    if (optional && error.code === "ENOENT") {
      return void 0;
    }
    throw new ConfigError(`cannot read ${file}: ${error.message}`);
  }
}
async function loadConfig(file = defaultConfigPath()) {
  const text3 = await readPrivate(file, false);
  const managedFile = managedBotsPath(file);
  const managed = await readPrivate(managedFile, true);
  return parseConfig(
    text3,
    file,
    managed === void 0 ? void 0 : { text: managed, source: managedFile }
  );
}
function mergeManaged(root, managed, managedBy) {
  let raw;
  try {
    raw = (0, import_yaml4.parse)(managed.text);
  } catch (error) {
    const line = error.linePos?.[0]?.line;
    throw new ConfigError(
      `${managed.source}: invalid YAML${line === void 0 ? "" : ` at line ${line}`}`
    );
  }
  if (raw === null || raw === void 0) {
    return;
  }
  const file = expectMap2(raw, managed.source);
  rejectUnknownKeys(
    file,
    ENVIRONMENT_SECTIONS.map(([section]) => section),
    managed.source
  );
  for (const [section, environment] of ENVIRONMENT_SECTIONS) {
    if (file[section] === void 0 || file[section] === null) {
      continue;
    }
    const entries = expectMap2(file[section], `${managed.source}: ${section}`);
    const own = root[section] === void 0 || root[section] === null ? {} : expectMap2(root[section], `${section}`);
    for (const [name, value] of Object.entries(entries)) {
      const where = `${managed.source}: ${section}.${name}`;
      const entry = expectMap2(value, where);
      rejectUnknownKeys(entry, ["api-key", "owner-id", "managed-by"], where);
      if (Object.hasOwn(own, name)) {
        continue;
      }
      const { "managed-by": by, ...bot } = entry;
      own[name] = bot;
      if (typeof by === "string") {
        managedBy.set(canonicalBotName(environment, name), by);
      }
    }
    root[section] = own;
  }
}
function parseConfig(text3, source = "config", managed, options = {}) {
  const { value, warnings, scoped } = collectUnknownKeys(
    () => parseConfigBody(text3, source, managed, options)
  );
  return warnings.length === 0 ? value : { ...value, warnings, ...scoped.size > 0 && { botWarnings: scoped } };
}
function parseConfigBody(text3, source, managed, options) {
  const readSettings = options.readFile ?? readSettingsFile;
  let raw;
  try {
    raw = (0, import_yaml4.parse)(text3);
  } catch (error) {
    throw new ConfigError(`${source}: invalid YAML: ${error.message}`);
  }
  const root = expectMap2(raw, source);
  const managedBy = /* @__PURE__ */ new Map();
  if (managed !== void 0) {
    mergeManaged(root, managed, managedBy);
  }
  if (root.github !== void 0) {
    throw new ConfigError(
      `${source}: github: moved to each bot's extensions.github.apps (the bot's GitHub Apps; see docs/github-tokens.md)`
    );
  }
  refuseRenamedKeys(root, ["sidecar"], source);
  rejectUnknownKeys(
    root,
    [
      "telegram",
      "telegram-test",
      "default-bot",
      "projects",
      "retention",
      "stale-after",
      "transcribe",
      "confirm",
      "telemetry",
      "switchboard"
    ],
    source
  );
  const defaultSwitchboardScope = root.switchboard === void 0 ? true : parseSwitchboard(root.switchboard, true, `${source}: switchboard`);
  const defaultTelemetry = root.telemetry === void 0 ? DEFAULT_TELEMETRY : parseTelemetry(root.telemetry, DEFAULT_TELEMETRY, `${source}: telemetry`);
  const defaultConfirm = root.confirm === void 0 ? "destructive" : parseConfirm(root.confirm, `${source}: confirm`);
  const defaultStaleAfterMs = root["stale-after"] === void 0 ? DEFAULT_STALE_AFTER_MS : parseStaleAfter(root["stale-after"], `${source}: stale-after`);
  const defaultTranscribe = root.transcribe === void 0 ? void 0 : parseTranscribe(root.transcribe, `${source}: transcribe`);
  const defaultRetentionMs = root.retention === void 0 ? DEFAULT_RETENTION_MS : parseDuration(root.retention, `${source}: retention`);
  if (root.telegram === void 0 && root["telegram-test"] === void 0) {
    throw new ConfigError(`${source}: telegram must configure at least one bot`);
  }
  const bots = /* @__PURE__ */ new Map();
  const invalidBots = /* @__PURE__ */ new Map();
  for (const [section, environment] of ENVIRONMENT_SECTIONS) {
    if (root[section] === void 0) {
      continue;
    }
    const telegram = expectMap2(root[section], `${source}: ${section}`);
    for (const [name, value] of Object.entries(telegram)) {
      const where = `${source}: ${section}.${name}`;
      const canonical = canonicalBotName(environment, name);
      const outerScope = setWarningScope(canonical);
      try {
        if (!BOT_NAME2.test(name)) {
          throw new ConfigError(`${where}: bot names may contain only letters, digits, _ and -`);
        }
        const settings = withSettings(expectMap2(value, where), where, source, readSettings);
        const bot = settings.bot;
        const baseOf = /* @__PURE__ */ __name((key) => settings.keys.has(key) ? settings.dir : void 0, "baseOf");
        refuseRenamedKeys(bot, ["sidecar", "wrapper"], where);
        if (bot.delegate !== void 0) {
          throw new ConfigError(
            `${where}: delegate: is now delegation: (mode, and a delegate: and triage: definition each)`
          );
        }
        if (bot.remote !== void 0) {
          if (bot["api-key"] !== void 0) {
            throw new ConfigError(
              `${where}: a remote bot has no api-key; its switchboard holds it`
            );
          }
          rejectUnknownKeys(bot, ["remote", "runner", "facts"], where);
          const remoteFacts = parseFacts(bot.facts, `${where}.facts`);
          bots.set(
            canonical,
            remoteBot(environment, name, parseRemote(bot.remote, `${where}.remote`), {
              ...bot.runner !== void 0 && bot.runner !== null && { runner: parseRunner(bot.runner, `${where}.runner`) },
              ...remoteFacts !== void 0 && { facts: remoteFacts }
            })
          );
          continue;
        }
        rejectUnknownKeys(
          bot,
          [
            "api-key",
            "owner-id",
            "retention",
            "stale-after",
            "delegation",
            "commands",
            "transcribe",
            "confirm",
            "widgets",
            "telemetry",
            "pinned-retention",
            "usage-retention",
            "pins-from",
            "keep-reaction",
            "quiet-notices",
            "dm-topics",
            "offline",
            "stream-drafts",
            "permission-relay",
            "permission-relay-timeout",
            "budget-alert",
            "switchboard",
            "alerts",
            "tags",
            "peers",
            "secretary",
            "status-message",
            "deliver-edits",
            "strangers",
            "dms",
            "welcome",
            "boosts",
            "guard",
            "watch",
            "webhooks",
            "apps",
            "telegram",
            "github",
            "inline",
            "jobs",
            "runner",
            "share",
            "creators",
            "sandboxes",
            "grants",
            "custody",
            "envoy",
            "roles",
            "instructions",
            "instructions-file",
            "extensions",
            "extension-paths",
            "facts"
          ],
          where
        );
        const share = bot.share === void 0 || bot.share === null ? void 0 : parseShare(bot.share, `${where}.share`);
        const strangers = parseStrangers(bot.strangers, `${where}.strangers`);
        const dms = bot.dms === void 0 || bot.dms === null ? void 0 : parseDms(bot.dms, `${where}.dms`, baseOf("dms"));
        const welcome = bot.welcome === void 0 || bot.welcome === null ? void 0 : parseWelcome(bot.welcome, `${where}.welcome`, baseOf("welcome"));
        const guard = bot.guard === void 0 || bot.guard === null ? void 0 : parseGuard(bot.guard, `${where}.guard`, baseOf("guard"));
        const webhooks = bot.webhooks === void 0 || bot.webhooks === null ? void 0 : parseWebhooks(bot.webhooks, `${where}.webhooks`);
        const watch2 = bot.watch === void 0 || bot.watch === null ? void 0 : parseWatch(bot.watch, `${where}.watch`, baseOf("watch"));
        const apps = bot.apps === void 0 || bot.apps === null ? void 0 : parseApps2(bot.apps, `${where}.apps`, baseOf("apps"));
        const extensions = bot.extensions === void 0 || bot.extensions === null ? void 0 : parseExtensionSections(
          bot.extensions,
          `${where}.extensions`,
          (name2) => settings.fileExtensions?.has(name2) === true ? settings.dir : baseOf("extensions")
        );
        if (settings.keys.has("extension-paths")) {
          throw new ConfigError(
            `${where}.extension-paths may not be in a settings file; keep it in the private config file`
          );
        }
        const extensionPaths = bot["extension-paths"] === void 0 || bot["extension-paths"] === null ? void 0 : parseExtensionPaths(bot["extension-paths"], `${where}.extension-paths`);
        const githubAccess = githubAccessOf(bot.github, extensions, where);
        for (const repoWatch of (watch2?.github?.repos ?? []).flatMap((entry) => [
          entry,
          ...Object.values(entry.byEvent ?? {})
        ])) {
          if (repoWatch.approveButton !== void 0 && apps === void 0) {
            throw new ConfigError(
              `${where}.watch.github.repos.${repoWatch.repo}.approve-button: Approve buttons need apps: configured for this bot`
            );
          }
        }
        let inline2;
        if (bot.inline !== void 0 && bot.inline !== null) {
          try {
            inline2 = parseInlineConfig(bot.inline, `${where}.inline`, { allowEmpty: true });
          } catch (cause) {
            throw new ConfigError(cause.message);
          }
        }
        const appsHandler = inline2 === void 0 ? void 0 : [...inline2.handlers.values()].find((handler) => handler.type === "apps");
        if (appsHandler !== void 0 && bot.apps === void 0) {
          throw new ConfigError(
            `${where}.inline.handlers.${appsHandler.keyword}: an apps handler needs apps: configured for this bot`
          );
        }
        if (apps !== void 0 && webhooks === void 0) {
          throw new ConfigError(
            `${where}.apps: apps are served on the webhook listener; configure webhooks: for this bot too`
          );
        }
        const telegramSettings = bot.telegram === void 0 || bot.telegram === null ? void 0 : parseTelegramSettings(bot.telegram, `${where}.telegram`);
        if (telegramSettings?.updates === "webhook" && webhooks?.publicUrl === void 0) {
          throw new ConfigError(
            `${where}.telegram.updates: webhook takes Telegram's updates on the webhook listener: configure webhooks: with its public-url for this bot too`
          );
        }
        const webhookRepo = watch2?.github?.repos.find((repo) => !isPolled(repo));
        if (webhookRepo !== void 0 && webhooks?.github === void 0) {
          throw new ConfigError(
            `${where}.watch.github.repos.${webhookRepo.repo}: source webhook needs webhooks.github with a secret for this bot`
          );
        }
        const boosts = bot.boosts === void 0 || bot.boosts === null ? void 0 : parseBoosts(bot.boosts, `${where}.boosts`);
        const peers = parsePeerLimits(bot.peers, `${where}.peers`);
        const secretary = bot.secretary === void 0 || bot.secretary === null ? void 0 : parseSecretary(bot.secretary, `${where}.secretary`);
        const statusMessage = parseStatusMessage(bot["status-message"], `${where}.status-message`);
        const deliverEdits = parseDeliverEdits(bot["deliver-edits"], `${where}.deliver-edits`);
        const alerts = parseAlerts(bot.alerts, `${where}.alerts`);
        const tags = parseTags(bot.tags, `${where}.tags`, {
          baseDir: baseOf("tags"),
          files: true
        });
        const quietNotices = bot["quiet-notices"] ?? true;
        if (typeof quietNotices !== "boolean") {
          throw new ConfigError(`${where}: quiet-notices must be true or false`);
        }
        const dmTopics = parseDmTopics(bot["dm-topics"], where);
        const offline = bot.offline ?? "hold";
        if (offline !== "hold" && offline !== "front-desk") {
          throw new ConfigError(`${where}: offline must be hold or front-desk`);
        }
        const streamDrafts = bot["stream-drafts"] ?? false;
        if (typeof streamDrafts !== "boolean") {
          throw new ConfigError(`${where}: stream-drafts must be true or false`);
        }
        const runner = bot.runner === void 0 || bot.runner === null ? void 0 : parseRunner(bot.runner, `${where}.runner`);
        const facts = parseFacts(bot.facts, `${where}.facts`);
        const sessionInstructions = parseInstructionsSource(
          { instructions: bot.instructions, "instructions-file": bot["instructions-file"] },
          where,
          baseOf("instructions-file")
        );
        const parsedRoles = bot.roles === void 0 || bot.roles === null ? void 0 : parseRoles(bot.roles, `${where}.roles`, baseOf("roles"));
        const roles2 = sessionInstructions === void 0 ? parsedRoles : { ...parsedRoles ?? DEFAULT_ROLES, instructions: sessionInstructions };
        const permissionRelay = bot["permission-relay"] ?? false;
        if (typeof permissionRelay !== "boolean") {
          throw new ConfigError(`${where}: permission-relay must be true or false`);
        }
        const budgetAlert = bot["budget-alert"] ?? false;
        if (typeof budgetAlert !== "boolean") {
          throw new ConfigError(`${where}: budget-alert must be true or false`);
        }
        const permissionRelayTimeoutMs = bot["permission-relay-timeout"] === void 0 ? DEFAULT_PERMISSION_RELAY_TIMEOUT_MS : parseShortDuration(
          bot["permission-relay-timeout"],
          `${where}: permission-relay-timeout`
        );
        const token = bot["api-key"];
        if (typeof token !== "string") {
          throw new ConfigError(`${where}: api-key must be a bot token as issued by BotFather`);
        }
        if (TENANT_KEY.test(token.trim())) {
          if (telegramSettings?.apiRoot === void 0) {
            throw new ConfigError(
              `${where}: api-key is a tenant's key; set telegram.api-root to its router's address`
            );
          }
        } else if (!TOKEN.test(token.trim())) {
          throw new ConfigError(
            telegramSettings?.apiRoot === void 0 ? `${where}: api-key must be a bot token as issued by BotFather` : `${where}: api-key must be a bot token as issued by BotFather, or a tenant's key from its router (t_<tenant>_<random>)`
          );
        }
        const ownerId = bot["owner-id"] ?? 0;
        if (bot["owner-id"] !== void 0 && (typeof ownerId !== "number" || !Number.isSafeInteger(ownerId) || ownerId <= 0)) {
          throw new ConfigError(`${where}: owner-id must be your numeric Telegram user ID`);
        }
        const retentionMs = bot.retention === void 0 ? defaultRetentionMs : parseDuration(bot.retention, `${where}: retention`);
        const delegate = bot.delegation === void 0 ? void 0 : parseDelegate(bot.delegation, `${where}.delegation`, baseOf("delegation"));
        const pinnedRetentionMs = parsePinnedRetention(
          bot["pinned-retention"],
          `${where}: pinned-retention`
        );
        const usageRetentionMs = bot["usage-retention"] === "forever" ? void 0 : bot["usage-retention"] === void 0 ? DEFAULT_USAGE_RETENTION_MS : parseDuration(bot["usage-retention"], `${where}: usage-retention`);
        const keepReaction = parseKeepReaction(bot["keep-reaction"], `${where}: keep-reaction`);
        const commands = parseCommands(bot.commands, `${where}.commands`, baseOf("commands"));
        const jobs = bot.jobs === void 0 || bot.jobs === null ? void 0 : parseJobs(bot.jobs, `${where}.jobs`, baseOf("jobs"));
        for (const handler of inline2?.handlers.values() ?? []) {
          if (handler.type !== "command") {
            continue;
          }
          const code = commands.get(handler.command)?.code;
          if (code === void 0) {
            throw new ConfigError(
              `${where}.inline.handlers.${handler.keyword}: ${handler.command} is not a command handled by code in ${where}.commands`
            );
          }
          if (handler.access === "any" && code.access !== "any") {
            throw new ConfigError(
              `${where}.inline.handlers.${handler.keyword}: access any needs ${where}.commands.${handler.command}.access: any too`
            );
          }
        }
        for (const [name2, command2] of commands) {
          if (command2.inline === void 0) {
            continue;
          }
          inline2 ??= parseInlineConfig({ handlers: {} }, `${where}.inline`, { allowEmpty: true });
          const taken = inline2.handlers.get(command2.inline);
          if (taken !== void 0 && !(taken.type === "command" && taken.command === name2)) {
            throw new ConfigError(
              `${where}.commands.${name2}.inline: the keyword ${command2.inline} is already a handler in ${where}.inline.handlers`
            );
          }
          if (taken === void 0) {
            inline2.handlers.set(command2.inline, {
              keyword: command2.inline,
              description: command2.description,
              // The command's own access (handler.access) is checked when it
              // runs; a command open to anyone is open to anyone inline too.
              access: command2.code?.access === "any" ? "any" : "access",
              type: "command",
              command: name2
            });
          }
        }
        if (inline2 !== void 0 && inline2.handlers.size === 0) {
          throw new ConfigError(
            `${where}.inline.handlers must name at least one handler (or a command its inline keyword)`
          );
        }
        if (inline2 !== void 0) {
          try {
            checkInlineMenu(inline2, `${where}.inline`);
          } catch (cause) {
            throw new ConfigError(cause.message);
          }
        }
        const appCommand = [...commands].find(([, command2]) => command2.app !== void 0);
        if (appCommand !== void 0 && apps === void 0) {
          throw new ConfigError(
            `${where}.commands.${appCommand[0]}: app commands need apps: configured for this bot`
          );
        }
        const transcribe = bot.transcribe === false ? void 0 : bot.transcribe === void 0 ? defaultTranscribe : parseTranscribe(bot.transcribe, `${where}.transcribe`, baseOf("transcribe"));
        const sandboxes = parseSandboxes(bot.creators, bot.sandboxes, where, ownerId, {
          fail: /* @__PURE__ */ __name((message) => {
            throw new ConfigError(message);
          }, "fail"),
          instructions: /* @__PURE__ */ __name((entry, at) => parseInstructionsSource(
            entry,
            at,
            baseOf(at.startsWith(`${where}.creators`) ? "creators" : "sandboxes")
          ), "instructions"),
          size: parseSize,
          duration: parseDuration,
          socket: /* @__PURE__ */ __name((value2, at) => parseSocketPath(value2, at), "socket"),
          roleProblem: /* @__PURE__ */ __name((role) => parsedRoles?.defined.has(role) === true ? void 0 : `${role} is not a role the bot defines (${where}.roles${parsedRoles === void 0 ? " defines none" : `: ${[...parsedRoles.defined.keys()].join(", ")}`})`, "roleProblem")
        });
        checkCreatorDms(sandboxes, dms, where);
        const grants = parseGrants(bot.grants, `${where}.grants`, {
          fail: /* @__PURE__ */ __name((message) => {
            throw new ConfigError(message);
          }, "fail"),
          roleProblem: /* @__PURE__ */ __name((role) => (parsedRoles ?? DEFAULT_ROLES).defined.has(role) ? void 0 : `${role} is not a role the bot defines (${[
            ...(parsedRoles ?? DEFAULT_ROLES).defined.keys()
          ].join(", ")})`, "roleProblem"),
          sandboxProblem: /* @__PURE__ */ __name((profile) => sandboxes?.profiles.has(profile) === true ? void 0 : `${profile} is not a sandbox profile of the bot (${where}.sandboxes${sandboxes === void 0 || sandboxes.profiles.size === 0 ? " defines none" : `: ${[...sandboxes.profiles.keys()].join(", ")}`})`, "sandboxProblem")
        });
        const custody = parseBotCustody(bot.custody, `${where}.custody`);
        const envoy = parseBotEnvoy(bot.envoy, `${where}.envoy`);
        const parsedBot = {
          name: canonical,
          environment,
          configName: name,
          fileKey: botFileKey(environment, name),
          token: new Secret(token.trim()),
          ownerId,
          setupMode: bot["owner-id"] === void 0,
          retentionMs,
          staleAfterMs: bot["stale-after"] === void 0 ? defaultStaleAfterMs : parseStaleAfter(bot["stale-after"], `${where}: stale-after`),
          ...delegate !== void 0 && { delegate },
          commands,
          ...transcribe !== void 0 && { transcribe },
          confirm: bot.confirm === void 0 ? defaultConfirm : parseConfirm(bot.confirm, `${where}: confirm`),
          ...bot.widgets !== void 0 && {
            widgets: parseWidgets(bot.widgets, `${where}.widgets`, baseOf("widgets"))
          },
          // A bot's own telemetry keys override the top-level ones, key by key.
          telemetry: bot.telemetry === void 0 ? defaultTelemetry : parseTelemetry(bot.telemetry, defaultTelemetry, `${where}.telemetry`),
          ...pinnedRetentionMs !== void 0 && { pinnedRetentionMs },
          ...usageRetentionMs !== void 0 && { usageRetentionMs },
          pinsFrom: parsePinsFrom(bot["pins-from"], `${where}: pins-from`),
          ...keepReaction !== void 0 && { keepReaction },
          quietNotices,
          ...dmTopics !== true && { dmTopics },
          ...offline === "front-desk" && { offline },
          ...streamDrafts && { streamDrafts: true },
          ...runner !== void 0 && { runner },
          ...facts !== void 0 && { facts },
          ...roles2 !== void 0 && { roles: roles2 },
          permissionRelay,
          permissionRelayTimeoutMs,
          ...budgetAlert && { budgetAlert: true },
          // A bot's own switchboard section overrides the top-level one.
          switchboardScope: bot.switchboard === void 0 ? defaultSwitchboardScope : parseSwitchboard(bot.switchboard, defaultSwitchboardScope, `${where}.switchboard`),
          alerts,
          tags,
          peers,
          ...secretary !== void 0 && { secretary },
          statusMessage,
          ...deliverEdits !== void 0 && { deliverEdits },
          strangers,
          ...dms !== void 0 && { dms },
          ...welcome !== void 0 && { welcome },
          ...boosts !== void 0 && { boosts },
          ...guard !== void 0 && { guard },
          ...watch2 !== void 0 && { watch: watch2 },
          ...webhooks !== void 0 && { webhooks },
          ...apps !== void 0 && { apps },
          ...telegramSettings !== void 0 && { telegram: telegramSettings },
          ...(() => {
            const all = withGithubSection(extensions, watch2, webhooks, githubAccess, where);
            return all === void 0 ? {} : { extensions: all };
          })(),
          ...extensionPaths !== void 0 && { extensionPaths },
          ...inline2 !== void 0 && { inline: inline2 },
          ...jobs !== void 0 && { jobs },
          ...share !== void 0 && { share },
          ...sandboxes !== void 0 && { sandboxes },
          ...grants !== void 0 && { grants },
          ...custody !== void 0 && { custody },
          ...envoy !== void 0 && { envoy },
          ...managedBy.has(canonical) && { managedBy: managedBy.get(canonical) }
        };
        checkTriageHandoff(parsedBot, where);
        checkRouteRoles(parsedBot, where);
        bots.set(canonical, parsedBot);
      } catch (error) {
        if (!(error instanceof ConfigError)) {
          throw error;
        }
        invalidBots.set(canonical, error.message);
      } finally {
        setWarningScope(outerScope);
      }
    }
  }
  if (bots.size === 0) {
    const first = invalidBots.values().next();
    throw new ConfigError(
      first.done === true ? `${source}: telegram must configure at least one bot` : first.value
    );
  }
  checkGithubBudget(bots, source);
  checkWebhookListeners(bots, source);
  const defaultBot = root["default-bot"];
  if (defaultBot !== void 0) {
    expectBot(defaultBot, bots, invalidBots, `${source}: default-bot`);
  }
  const projects = /* @__PURE__ */ new Map();
  if (root.projects !== void 0) {
    for (const [dir, bot] of Object.entries(expectMap2(root.projects, `${source}: projects`))) {
      const where = `${source}: projects.${dir}`;
      expectBot(bot, bots, invalidBots, where);
      projects.set(normaliseDir(dir, where), bot);
    }
  }
  return {
    bots,
    ...typeof defaultBot === "string" && { defaultBot },
    projects,
    ...root.telemetry !== void 0 && { telemetry: defaultTelemetry },
    ...invalidBots.size > 0 && { invalidBots }
  };
}
function checkCreatorDms(sandboxes, dms, where) {
  for (const userId of dms?.users.keys() ?? []) {
    const creator = sandboxes?.creators.get(userId);
    if (creator !== void 0) {
      throw new ConfigError(
        `${where}.dms.users.${userId}: ${creator.name} is a creator; their DM goes to their sandbox (${creator.sandbox})`
      );
    }
  }
}
function parseCommands(value, where, baseDir) {
  const commands = parseCommandEntries(value, where, { baseDir, apps: true });
  if (!commands.has("start")) {
    commands.set("start", { description: DEFAULT_START_DESCRIPTION });
  }
  return commands;
}
function parseCommandEntries(value, where, options = {}) {
  const commands = /* @__PURE__ */ new Map();
  const entries = value === void 0 ? {} : expectMap2(value, where);
  for (const [name, spec] of Object.entries(entries)) {
    const at = `${where}.${name}`;
    if (!COMMAND_NAME.test(name)) {
      throw new ConfigError(
        `${at}: command names may contain only lowercase letters, digits and _ (up to 32)`
      );
    }
    if (isReservedCommand(name)) {
      throw new ConfigError(
        `${at}: /${name} is one of teleclaude's own commands, which the switchboard answers itself (reserved: ${RESERVED_COMMANDS.map((c) => `/${c}`).join(" ")})`
      );
    }
    const map2 = spec === null ? {} : expectMap2(spec, at);
    rejectUnknownKeys(
      map2,
      [
        "description",
        "response",
        "photo",
        "ephemeral",
        "session",
        "role",
        // A session's commands arrive parsed already (the project file was read by ctl).
        "access",
        "where",
        ...options.wire === true ? ["code"] : ["handler", "limits", "inline", "dialog", "capabilities", "presses"],
        ...options.apps === true ? ["app"] : []
      ],
      at
    );
    const code = options.wire === true ? map2.code === void 0 ? void 0 : checkCodeSpec(map2.code, `${at}.code`) : map2.handler === void 0 ? void 0 : parseCodeCommand(map2, at, options.baseDir);
    if (options.wire !== true && map2.presses !== void 0) {
      const presses = checkPresses(map2.presses, code?.access, `${at}.presses`);
      if (code !== void 0 && presses !== void 0) {
        code.presses = presses;
      }
    }
    if (code !== void 0 && (name === "start" || map2.response !== void 0 || map2.photo !== void 0)) {
      throw new ConfigError(
        `${at}: a command with a handler has no response or photo (and /start has none)`
      );
    }
    if (code === void 0 && (map2.limits !== void 0 || map2.inline !== void 0 || map2.dialog !== void 0)) {
      throw new ConfigError(`${at}: limits, inline and dialog are for commands with a handler`);
    }
    const anyone = code !== void 0 ? code.access === "any" : map2.access === "any";
    if (code === void 0 && map2.access !== void 0) {
      if (map2.access !== "any") {
        throw new ConfigError(
          `${at}.access: a command without a handler takes only access: any (access, owner and lists of ids are for commands with a handler)`
        );
      }
      if (map2.response === void 0 && map2.photo === void 0 && map2.app === void 0) {
        throw new ConfigError(
          `${at}.access: any is only for commands answered without a session or a model (response, photo, app or a handler); a session answers this one`
        );
      }
    } else if (code !== void 0 && options.wire === true && map2.access !== void 0) {
      if (map2.access !== "any" || !anyone) {
        throw new ConfigError(`${at}.access must be any, as its handler's, or left out`);
      }
    }
    let usableIn;
    if (map2.where !== void 0) {
      if (code === void 0 && map2.response === void 0 && map2.photo === void 0 && map2.app === void 0) {
        throw new ConfigError(
          `${at}.where is for commands the switchboard answers (response, photo, app or a handler); a session answers this one`
        );
      }
      usableIn = parseCommandWhere(map2.where, `${at}.where`);
    }
    const inlineKeyword = map2.inline === true ? name : map2.inline;
    if (inlineKeyword !== void 0 && (typeof inlineKeyword !== "string" || !INLINE_KEYWORD.test(inlineKeyword))) {
      throw new ConfigError(
        `${at}.inline must be true (the command's name) or a keyword: 1-32 lower-case letters, digits, _ or -`
      );
    }
    if (map2.app !== void 0) {
      if (typeof map2.app !== "string" || checkAppId(map2.app) !== void 0) {
        throw new ConfigError(`${at}.app must be the id of an app`);
      }
      if (map2.response !== void 0 || map2.photo !== void 0 || name === "start") {
        throw new ConfigError(`${at}: a command that opens an app has no response or photo`);
      }
      if (code !== void 0) {
        throw new ConfigError(`${at}: a command either opens an app or has a handler`);
      }
    }
    const description = map2.description ?? (name === "start" ? DEFAULT_START_DESCRIPTION : void 0);
    if (typeof description !== "string" || description.trim() === "" || description.length > 256) {
      throw new ConfigError(`${at}.description must be a text of up to 256 characters`);
    }
    if (map2.response !== void 0 && (typeof map2.response !== "string" || map2.response.trim() === "")) {
      throw new ConfigError(`${at}.response must be a non-empty text`);
    }
    if (map2.ephemeral !== void 0 && typeof map2.ephemeral !== "boolean") {
      throw new ConfigError(`${at}.ephemeral must be true or false`);
    }
    const photo = map2.photo === void 0 ? void 0 : checkPhoto(map2.photo, `${at}.photo`, options.baseDir);
    const session = asConfigError(() => parseRouteSession(map2.session, at));
    const role = asConfigError(() => parseRouteRole(map2.role, at, map2.session));
    commands.set(name, {
      description: description.trim(),
      ...typeof map2.response === "string" && { response: map2.response },
      ...photo !== void 0 && { photo },
      ...map2.ephemeral === true && { ephemeral: true },
      ...typeof map2.app === "string" && { app: map2.app },
      ...code !== void 0 && { code },
      ...anyone && { access: "any" },
      ...usableIn !== void 0 && { where: usableIn },
      ...typeof inlineKeyword === "string" && { inline: inlineKeyword },
      ...session !== void 0 && { session },
      ...role !== void 0 && { role }
    });
  }
  return commands;
}
function checkHandlerFiles(dir, run2, at) {
  let info;
  try {
    info = statSync(dir);
  } catch (error) {
    throw new ConfigError(`${at}.dir: cannot read ${dir}: ${error.message}`);
  }
  if (!info.isDirectory()) {
    throw new ConfigError(`${at}.dir: ${dir} is not a folder`);
  }
  if (typeof run2 !== "string" || run2.trim() === "" || path3.isAbsolute(run2) || run2.split(/[\\/]/).includes("..")) {
    throw new ConfigError(`${at}.run must be a file in the handler's folder`);
  }
  const file = path3.join(dir, run2.trim());
  let isFile = false;
  try {
    isFile = statSync(file).isFile();
  } catch (error) {
    throw new ConfigError(`${at}.run: cannot read ${file}: ${error.message}`);
  }
  if (!isFile) {
    throw new ConfigError(`${at}.run: ${file} is not a file`);
  }
  return run2.trim();
}
function checkHandlerArgs(args, at) {
  if (!Array.isArray(args) || args.length > 32 || !args.every((arg) => typeof arg === "string" && arg.length <= 1024)) {
    throw new ConfigError(`${at}.args must be a list of up to 32 texts`);
  }
  return args;
}
function checkCodeAccess(value, at) {
  if (value === void 0 || value === "access") {
    return "access";
  }
  if (value === "owner" || value === "any") {
    return value;
  }
  if (Array.isArray(value) && value.length > 0 && value.length <= 200 && value.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)) {
    return value;
  }
  throw new ConfigError(`${at} must be access, owner, any or a list of Telegram user ids`);
}
function checkPresses(value, access, at) {
  if (value !== "any" && value !== "starter") {
    throw new ConfigError(`${at} must be starter or any`);
  }
  if (access !== "any") {
    throw new ConfigError(
      `${at} is only for commands with a handler (handler: {type: code}) and access: any`
    );
  }
  return value === "any" ? "any" : void 0;
}
function parseCodeCommand(map2, at, baseDir) {
  const handler = expectMap2(map2.handler, `${at}.handler`);
  rejectUnknownKeys(handler, ["type", "dir", "run", "args", "env"], `${at}.handler`);
  if (handler.type !== "code") {
    throw new ConfigError(`${at}.handler.type must be code`);
  }
  if (typeof handler.dir !== "string" || handler.dir.trim() === "") {
    throw new ConfigError(`${at}.handler.dir must be the path of a folder`);
  }
  const expanded = expandHome(handler.dir.trim());
  let dir;
  if (path3.isAbsolute(expanded)) {
    dir = expanded;
  } else if (baseDir !== void 0) {
    dir = path3.resolve(baseDir, expanded);
  } else {
    throw new ConfigError(`${at}.handler.dir must be an absolute path (or start with ~/)`);
  }
  const run2 = checkHandlerFiles(dir, handler.run, `${at}.handler`);
  const args = checkHandlerArgs(handler.args ?? [], `${at}.handler`);
  const env = checkHandlerEnv(handler.env, `${at}.handler`);
  const access = checkCodeAccess(map2.access, `${at}.access`);
  const limits = {
    rate: DEFAULT_CODE_RATE,
    timeoutMs: DEFAULT_CODE_TIMEOUT_MS
  };
  if (map2.limits !== void 0) {
    const given = expectMap2(map2.limits, `${at}.limits`);
    dropStorageBytes(given, `${at}.limits`);
    rejectUnknownKeys(given, ["rate", "timeout"], `${at}.limits`);
    if (given.rate !== void 0) {
      const rate = parseRate(given.rate);
      if (rate === void 0) {
        throw new ConfigError(`${at}.limits.rate must be a rate such as 6/min or 1/s`);
      }
      limits.rate = rate;
    }
    if (given.timeout !== void 0) {
      const timeout = parseTimeout(given.timeout);
      if (timeout === void 0) {
        throw new ConfigError(`${at}.limits.timeout must be from 1s to 10m, such as 60s or 2m`);
      }
      limits.timeoutMs = timeout;
    }
  }
  const dialog = checkDialogMode(map2.dialog, `${at}.dialog`);
  const capabilities = map2.capabilities === void 0 ? void 0 : checkCapabilities(map2.capabilities, `${at}.capabilities`);
  return {
    handler: { type: "code", dir, run: run2, args, ...env !== void 0 && { env } },
    access,
    limits,
    ...dialog !== void 0 && { dialog },
    ...capabilities !== void 0 && { capabilities }
  };
}
function checkCapabilities(value, at) {
  const map2 = expectMap2(value, at);
  rejectUnknownKeys(map2, ["calls", "chats"], at);
  const calls = map2.calls;
  if (!Array.isArray(calls) || !calls.every(
    (call2) => typeof call2 === "string" && WIRE_CALLS.includes(call2)
  )) {
    throw new ConfigError(
      `${at}.calls must list the SDK calls the program makes, of: ${WIRE_CALLS.filter((call2) => call2 !== "log").join(", ")}`
    );
  }
  const chats = map2.chats;
  if (chats !== void 0 && (!Array.isArray(chats) || !chats.every(
    (chat) => chat === "owner" || Number.isSafeInteger(chat) && chat !== 0
  ))) {
    throw new ConfigError(`${at}.chats must list chat ids (or owner, your private chat)`);
  }
  return {
    calls: [...new Set(calls)],
    ...chats !== void 0 && { chats }
  };
}
function parseJobs(value, where, baseDir) {
  const jobs = /* @__PURE__ */ new Map();
  for (const [name, entry] of Object.entries(expectMap2(value, where))) {
    const at = `${where}.${name}`;
    if (!JOB_NAME.test(name)) {
      throw new ConfigError(
        `${at}: a job's name is 1 to 32 lowercase letters, digits and dashes, starting with a letter or digit`
      );
    }
    const map2 = expectMap2(entry, at);
    rejectUnknownKeys(
      map2,
      ["schedule", "timezone", "chat", "thread", "handler", "limits", "capabilities", "unjailed"],
      at
    );
    if (typeof map2.schedule !== "string") {
      throw new ConfigError(`${at}.schedule is required: a cron expression such as "0 9 * * *"`);
    }
    if (map2.timezone !== void 0 && typeof map2.timezone !== "string") {
      throw new ConfigError(`${at}.timezone must be a time zone such as Europe/Paris`);
    }
    let schedule;
    try {
      schedule = parseSchedule(map2.schedule, map2.timezone);
    } catch (error) {
      throw new ConfigError(`${at}.schedule: ${error.message}`);
    }
    const { chat, thread } = map2;
    if (chat !== void 0 && (!Number.isSafeInteger(chat) || chat === 0)) {
      throw new ConfigError(`${at}.chat must be a chat's numeric id`);
    }
    if (thread !== void 0 && (!Number.isSafeInteger(thread) || thread <= 0)) {
      throw new ConfigError(`${at}.thread must be a topic's numeric id`);
    }
    if (thread !== void 0 && chat === void 0) {
      throw new ConfigError(`${at}.thread needs chat: the chat the topic is in`);
    }
    if (map2.limits !== void 0 && expectMap2(map2.limits, `${at}.limits`).rate !== void 0) {
      throw new ConfigError(`${at}.limits.rate: a job runs by its schedule; no rate`);
    }
    if (map2.unjailed !== void 0 && typeof map2.unjailed !== "boolean") {
      throw new ConfigError(`${at}.unjailed must be true or false`);
    }
    const code = parseCodeCommand(
      { handler: map2.handler, limits: map2.limits, capabilities: map2.capabilities },
      at,
      baseDir
    );
    jobs.set(name, {
      schedule,
      ...chat !== void 0 && { chatId: chat },
      ...thread !== void 0 && { threadId: thread },
      ...map2.unjailed !== void 0 && { unjailed: map2.unjailed },
      code: { ...code, access: "owner" }
    });
  }
  return jobs;
}
function checkHandlerEnv(value, at) {
  if (value === void 0) {
    return void 0;
  }
  const error = checkEnvNames(value);
  if (error !== void 0) {
    throw new ConfigError(`${at}.env ${error}`);
  }
  return [...value];
}
function checkDialogMode(value, at) {
  if (value === void 0) {
    return void 0;
  }
  if (value === "shared") {
    throw new ConfigError(`${at}: shared dialogues are planned, not available yet`);
  }
  if (typeof value !== "string" || !DIALOG_MODES.includes(value)) {
    throw new ConfigError(`${at} must be restart (the default) or concurrent`);
  }
  return value;
}
function checkCodeSpec(value, at) {
  const map2 = expectMap2(value, at);
  rejectUnknownKeys(map2, ["handler", "access", "limits", "dialog", "capabilities", "presses"], at);
  const handler = expectMap2(map2.handler, `${at}.handler`);
  rejectUnknownKeys(handler, ["type", "dir", "run", "args", "env"], `${at}.handler`);
  if (handler.type !== "code" || typeof handler.dir !== "string" || !path3.isAbsolute(handler.dir)) {
    throw new ConfigError(`${at}.handler must be {type: code} with an absolute dir`);
  }
  const run2 = checkHandlerFiles(handler.dir, handler.run, `${at}.handler`);
  const args = checkHandlerArgs(handler.args ?? [], `${at}.handler`);
  const env = checkHandlerEnv(handler.env, `${at}.handler`);
  const access = checkCodeAccess(map2.access, `${at}.access`);
  const limits = expectMap2(map2.limits, `${at}.limits`);
  const rate = limits.rate;
  const positive = /* @__PURE__ */ __name((n, max) => typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= max, "positive");
  if (rate === void 0 || typeof rate !== "object" || !positive(rate.count, 1e6) || !positive(rate.windowMs, 36e5) || !positive(limits.timeoutMs, 6e5)) {
    throw new ConfigError(`${at}.limits are not valid`);
  }
  const dialog = checkDialogMode(map2.dialog, `${at}.dialog`);
  const capabilities = map2.capabilities === void 0 ? void 0 : checkCapabilities(map2.capabilities, `${at}.capabilities`);
  const presses = map2.presses === void 0 ? void 0 : checkPresses(map2.presses, access, `${at}.presses`);
  return {
    handler: { type: "code", dir: handler.dir, run: run2, args, ...env !== void 0 && { env } },
    access,
    limits: {
      rate: { count: rate.count, windowMs: rate.windowMs },
      timeoutMs: limits.timeoutMs
    },
    ...dialog !== void 0 && { dialog },
    ...capabilities !== void 0 && { capabilities },
    ...presses !== void 0 && { presses }
  };
}
function checkPhoto(value, where, baseDir) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${where} must be the path of an image file`);
  }
  const expanded = expandHome(value.trim());
  let file;
  if (path3.isAbsolute(expanded)) {
    file = expanded;
  } else if (baseDir !== void 0) {
    file = path3.resolve(baseDir, expanded);
  } else {
    throw new ConfigError(`${where} must be an absolute path (or start with ~/)`);
  }
  if (!PHOTO_EXTENSIONS.includes(path3.extname(file).toLowerCase())) {
    throw new ConfigError(`${where}: ${file} must be a ${PHOTO_EXTENSIONS.join(", ")} image`);
  }
  let info;
  try {
    info = statSync(file);
  } catch (error) {
    throw new ConfigError(`${where}: cannot read ${file}: ${error.message}`);
  }
  if (!info.isFile()) {
    throw new ConfigError(`${where}: ${file} is not a file`);
  }
  if (info.size > MAX_PHOTO_BYTES) {
    throw new ConfigError(`${where}: ${file} is larger than 10 MB`);
  }
  return file;
}
function parseDelegate(value, where, baseDir) {
  const map2 = expectMap2(value, where);
  if (map2.model !== void 0) {
    throw new ConfigError(
      `${where}.model is now a model per helper: ${where}.delegate.model and ${where}.triage.model`
    );
  }
  if (map2.instructions !== void 0) {
    throw new ConfigError(
      `${where}.instructions is now an instructions-file per helper: ${where}.delegate.instructions-file and ${where}.triage.instructions-file`
    );
  }
  rejectUnknownKeys(map2, ["mode", "triage", "delegate"], where);
  const mode = map2.mode ?? "delegate";
  if (typeof mode === "string" && OLD_DELEGATE_MODES[mode] !== void 0) {
    throw new ConfigError(`${where}: mode: ${mode} is now mode: ${OLD_DELEGATE_MODES[mode]}`);
  }
  if (typeof mode !== "string" || !DELEGATE_MODES.includes(mode)) {
    throw new ConfigError(`${where}.mode must be one of ${DELEGATE_MODES.join(", ")}`);
  }
  const definitions = {};
  for (const helper of ["triage", "delegate"]) {
    const given = map2[helper];
    if (given === void 0 || given === null) {
      continue;
    }
    const at = `${where}.${helper}`;
    const { handoff, history, ...definition } = expectMap2(given, at);
    if (helper === "delegate" && handoff !== void 0) {
      throw new ConfigError(`${at}.handoff: only the triage helper hands messages to roles`);
    }
    if (helper === "delegate" && history !== void 0) {
      throw new ConfigError(`${at}.history: only the triage helper reads the conversation`);
    }
    rejectUnknownKeys(definition, ["instructions", "instructions-file", "model"], at);
    const spec = looseRouteSpecOf({ ...definition, route: helper }, at, {
      allowed: [helper],
      default: helper,
      readInstructions: /* @__PURE__ */ __name((file, fileAt) => readInstructionsFile(file, fileAt, baseDir), "readInstructions")
    });
    const parsed = spec[helper];
    const handoffs = helper === "triage" && handoff !== void 0 && handoff !== null ? parseTriageHandoff(handoff, `${at}.handoff`) : void 0;
    const reads = helper === "triage" && history !== void 0 && history !== null ? parseTriageHistory(history, `${at}.history`) : void 0;
    if (parsed !== void 0 || handoffs !== void 0 || reads !== void 0) {
      definitions[helper] = {
        ...parsed,
        ...handoffs !== void 0 && { handoff: handoffs },
        ...reads !== void 0 && { history: reads }
      };
    }
  }
  return { mode, ...definitions };
}
function parseTriageHistory(value, where) {
  const map2 = expectMap2(value, where);
  const unknown = Object.keys(map2).filter((key) => key !== "within" && key !== "max");
  if (unknown.length > 0) {
    throw new ConfigError(`${where}: unknown key ${unknown[0]} (within, max)`);
  }
  const withinMs = map2.within === void 0 ? DEFAULT_TRIAGE_HISTORY.withinMs : parseShortDuration(map2.within, `${where}.within`);
  const max = map2.max ?? DEFAULT_TRIAGE_HISTORY.max;
  if (typeof max !== "number" || !Number.isSafeInteger(max) || max < 1 || max > 100) {
    throw new ConfigError(`${where}.max must be a whole number from 1 to 100`);
  }
  return { withinMs, max };
}
function parseTriageHandoff(value, where) {
  const map2 = expectMap2(value, where);
  const handoffs = [];
  const text3 = /* @__PURE__ */ __name((given, at, what) => {
    if (typeof given !== "string" || given.trim() === "") {
      throw new ConfigError(`${at} must say ${what}`);
    }
    if (given.length > 1e3) {
      throw new ConfigError(`${at} is longer than 1000 characters`);
    }
    return given.trim();
  }, "text");
  for (const [role, entry] of Object.entries(map2)) {
    if (!ROLE_NAME.test(role)) {
      throw new ConfigError(`${where}: ${role} is not a role name`);
    }
    const at = `${where}.${role}`;
    const takes = 'what the role takes, such as "Requests to draw a picture."';
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      handoffs.push({ role, description: text3(entry, at, takes) });
      continue;
    }
    const long = expectMap2(entry, at);
    const unknown = Object.keys(long).filter((key) => key !== "takes" && key !== "unavailable");
    if (unknown.length > 0) {
      throw new ConfigError(`${at}: unknown key ${unknown[0]} (takes, unavailable)`);
    }
    if (long.takes === void 0) {
      throw new ConfigError(`${at}.takes is required: ${takes}`);
    }
    const description = text3(long.takes, `${at}.takes`, takes);
    if (long.unavailable === void 0) {
      handoffs.push({ role, description });
      continue;
    }
    const unavailableAt = `${at}.unavailable`;
    const given = long.unavailable === null ? {} : expectMap2(long.unavailable, unavailableAt);
    const extra = Object.keys(given).filter((key) => key !== "answer" && key !== "warn-owner");
    if (extra.length > 0) {
      throw new ConfigError(`${unavailableAt}: unknown key ${extra[0]} (answer, warn-owner)`);
    }
    const warnOwner = given["warn-owner"];
    if (warnOwner !== void 0 && typeof warnOwner !== "boolean") {
      throw new ConfigError(`${unavailableAt}.warn-owner must be true or false`);
    }
    const answer = given.answer === void 0 ? void 0 : text3(given.answer, `${unavailableAt}.answer`, "what the person is told");
    handoffs.push({
      role,
      description,
      unavailable: {
        ...answer !== void 0 && { answer },
        ...warnOwner === true && { warnOwner: true }
      }
    });
  }
  if (handoffs.length === 0) {
    throw new ConfigError(`${where} must name at least one role`);
  }
  return handoffs;
}
function checkTriageHandoff(bot, where) {
  const defined = bot.roles?.defined ?? DEFAULT_ROLES.defined;
  for (const { role } of bot.delegate?.triage?.handoff ?? []) {
    if (!defined.has(role)) {
      const names = [...defined.keys()].filter((name) => name !== FRONT_DESK_ROLE);
      throw new ConfigError(
        `${where}.delegation.triage.handoff.${role}: ${role} is not a role the bot defines (${names.length === 0 ? "its roles: defines none" : `its roles: ${names.join(", ")}`})`
      );
    }
  }
}
function expectMap2(value, where) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be a mapping`);
  }
  return value;
}
function parseSocketPath(value, where) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${where}: socket must be the socket's path`);
  }
  const socket = normaliseDir(value.trim(), `${where}.socket`);
  if (Buffer.byteLength(socket) > MAX_SHARED_SOCKET) {
    throw new ConfigError(`${where}: the socket path is longer than ${MAX_SHARED_SOCKET} bytes`);
  }
  return socket;
}
function parseShare(value, where) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["socket", "group", "users", "trusted"], where);
  const socket = parseSocketPath(map2.socket, where);
  if (typeof map2.group !== "string" || !OS_NAME.test(map2.group)) {
    throw new ConfigError(`${where}: group must name an OS group`);
  }
  let users;
  if (map2.users !== void 0) {
    if (!Array.isArray(map2.users) || map2.users.length === 0 || !map2.users.every((user) => typeof user === "string" && SHARE_ENTRY.test(user))) {
      throw new ConfigError(
        `${where}: users must list OS users: user, user@host, with * for any part (alice@*, *@laptop)`
      );
    }
    users = map2.users;
  }
  let trusted;
  if (map2.trusted === "*" || Array.isArray(map2.trusted) && map2.trusted.includes("*")) {
    if (Array.isArray(map2.trusted) && map2.trusted.length > 1) {
      throw new ConfigError(`${where}: trusted is "*" or a list of OS user names, not both`);
    }
    trusted = "*";
  } else if (map2.trusted !== void 0) {
    if (!Array.isArray(map2.trusted) || !map2.trusted.every((user) => typeof user === "string" && SHARE_ENTRY.test(user))) {
      throw new ConfigError(
        `${where}: trusted must list OS users (user, user@host, with * for any part), or be "*"`
      );
    }
    trusted = map2.trusted;
    const outside = users === void 0 ? [] : trusted.filter((user) => !user.includes("*") && !coveredByUsers(user, users ?? []));
    if (outside.length > 0) {
      throw new ConfigError(
        `${where}: trusted users must be among users (${outside.join(", ")} is not)`
      );
    }
  }
  return {
    socket,
    group: map2.group,
    ...users !== void 0 && { users },
    ...trusted !== void 0 && trusted.length > 0 && { trusted }
  };
}
function parseRemote(value, where) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["socket", "ssh", "command"], where);
  if (map2.ssh !== void 0) {
    if (map2.socket !== void 0) {
      throw new ConfigError(`${where}: give socket (this host) or ssh (another host), not both`);
    }
    return { ssh: parseSshRemote(map2.ssh, map2.command, where) };
  }
  if (map2.command !== void 0) {
    throw new ConfigError(`${where}: command goes with ssh`);
  }
  return { socket: parseSocketPath(map2.socket, where) };
}
function parseSshRemote(destination, command2, where) {
  if (typeof destination !== "string" || !SSH_DESTINATION.test(destination.trim())) {
    throw new ConfigError(`${where}.ssh: give ssh's destination, [user@]host`);
  }
  if (command2 !== void 0 && (typeof command2 !== "string" || command2.trim() === "" || /[\n\r\0]/.test(command2))) {
    throw new ConfigError(`${where}.command: give how to run teleclaude there, on one line`);
  }
  return {
    destination: destination.trim(),
    command: typeof command2 === "string" ? command2.trim() : DEFAULT_RELAY_COMMAND
  };
}
function remoteBot(environment, name, remote, extra = {}) {
  return {
    name: canonicalBotName(environment, name),
    environment,
    configName: name,
    fileKey: botFileKey(environment, name),
    // No token: the switchboard holds it, and nothing here talks to Telegram.
    token: new Secret(""),
    ownerId: 0,
    setupMode: false,
    retentionMs: DEFAULT_RETENTION_MS,
    staleAfterMs: DEFAULT_STALE_AFTER_MS,
    commands: /* @__PURE__ */ new Map(),
    confirm: "destructive",
    telemetry: DEFAULT_TELEMETRY,
    pinsFrom: parsePinsFrom(void 0, name),
    quietNotices: true,
    permissionRelay: false,
    permissionRelayTimeoutMs: DEFAULT_PERMISSION_RELAY_TIMEOUT_MS,
    switchboardScope: false,
    alerts: DEFAULT_ALERTS,
    tags: [],
    remote,
    ...extra.runner !== void 0 && { runner: extra.runner },
    ...extra.facts !== void 0 && { facts: extra.facts }
  };
}
function parseFacts(value, where) {
  if (value === void 0 || value === null) {
    return void 0;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(
      `${where} must be a map: every, dir-size-every, dir-size-budget, budget-every`
    );
  }
  const map2 = value;
  rejectUnknownKeys(map2, ["every", "dir-size-every", "dir-size-budget", "budget-every"], where);
  const duration = /* @__PURE__ */ __name((key, fallback) => map2[key] === void 0 ? fallback : parseShortDuration(map2[key], `${where}.${key}`), "duration");
  return {
    everyMs: duration("every", DEFAULT_FACTS.everyMs),
    dirSizeEveryMs: duration("dir-size-every", DEFAULT_FACTS.dirSizeEveryMs),
    dirSizeBudgetMs: duration("dir-size-budget", DEFAULT_FACTS.dirSizeBudgetMs),
    budgetEveryMs: duration("budget-every", DEFAULT_FACTS.budgetEveryMs)
  };
}
function parseSwitchboard(value, base, where) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["scope"], where);
  if (map2.scope === void 0) {
    return base;
  }
  if (typeof map2.scope !== "boolean") {
    throw new ConfigError(`${where}: scope must be true or false`);
  }
  return map2.scope;
}
function githubAccessOf(legacy, extensions, where) {
  const section = extensions?.find((entry) => entry.name === "github");
  const hasLegacy = legacy !== void 0 && legacy !== null;
  if (section !== void 0 && hasLegacy) {
    throw new ConfigError(
      `${where}: github is set both in github: and in extensions.github; keep it in extensions.github`
    );
  }
  if (section?.baseDir !== void 0) {
    throw new ConfigError(
      `${section.where} may not be in a settings file; keep it in the private config file`
    );
  }
  if (section !== void 0) {
    const map2 = section.value;
    if (typeof map2 !== "object" || map2 === null || Object.keys(map2).length === 0) {
      return {};
    }
    warnOlderUserAuth(map2, section.where);
    return { value: map2, at: section.where };
  }
  if (hasLegacy) {
    noteWarning(`${where}.github has moved to ${where}.extensions.github (still read; move it)`);
    warnOlderUserAuth(legacy, `${where}.github`);
    return { value: legacy, at: `${where}.github` };
  }
  return {};
}
function warnOlderUserAuth(section, where) {
  if (typeof section !== "object" || section === null) {
    return;
  }
  const userAuth = section["user-auth"];
  if (typeof userAuth === "object" && userAuth !== null && ("client-id" in userAuth || "client-secret-file" in userAuth)) {
    noteWarning(
      `${where}.user-auth: client-id and client-secret-file have moved to the App's entry in ${where}.apps (still read; move them)`
    );
  }
}
function withGithubSection(extensions, watch2, webhooks, github, where) {
  const section = extensions?.find((entry) => entry.name === "github");
  if (section === void 0 && watch2?.github === void 0 && webhooks?.github === void 0 && github.value === void 0) {
    return extensions;
  }
  const value = {
    ...watch2?.github !== void 0 && { watch: watch2.github },
    ...webhooks?.github !== void 0 && { webhook: webhooks.github },
    ...github.value !== void 0 && { access: github.value, accessAt: github.at }
  };
  return [
    ...(extensions ?? []).filter((entry) => entry !== section),
    { name: "github", value, where: section?.where ?? `${where}.extensions.github` }
  ];
}
function parseExtensionPaths(value, where) {
  const map2 = expectMap2(value, where);
  const paths = /* @__PURE__ */ new Map();
  for (const [name, entry] of Object.entries(map2)) {
    if (!EXTENSION_SECTION_NAME.test(name)) {
      throw new ConfigError(
        `${where}: ${name} is not an extension name (a-z, 0-9 and -, starting with a letter)`
      );
    }
    paths.set(name, resolvePath(entry, `${where}.${name}`, void 0));
  }
  return paths;
}
function parseExtensionSections(value, where, base) {
  const map2 = expectMap2(value, where);
  const sections = [];
  for (const [name, section] of Object.entries(map2)) {
    if (!EXTENSION_SECTION_NAME.test(name)) {
      throw new ConfigError(
        `${where}: ${name} is not an extension name (a-z, 0-9 and -, starting with a letter)`
      );
    }
    if (section === false) {
      continue;
    }
    const baseDir = typeof base === "function" ? base(name) : base;
    sections.push({
      name,
      value: section === true || section === null ? {} : section,
      where: `${where}.${name}`,
      ...baseDir !== void 0 && { baseDir }
    });
  }
  return sections;
}
function dropStorageBytes(map2, where) {
  if (Object.hasOwn(map2, "storage-bytes")) {
    delete map2["storage-bytes"];
    noteWarning(
      `${where}.storage-bytes is no longer used (programs keep their own data: docs/apps.md#your-apps-data); remove it`
    );
  }
}
function rejectUnknownKeys(map2, known2, where) {
  checkUnknownKeys(map2, known2, where, (message) => new ConfigError(message));
}
function parseShortDuration(value, where) {
  const match = typeof value === "string" ? /^\s*(\d+)\s*([smh])\s*$/i.exec(value) : null;
  const amount = Number(match?.[1]);
  const unit = SHORT_UNITS[match?.[2]?.toLowerCase() ?? ""];
  if (unit === void 0 || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new ConfigError(`${where} must be a duration such as 90s, 2m (minutes) or 1h`);
  }
  return amount * unit;
}
function parseTags(value, where, options = {}) {
  if (value === void 0 || value === null) {
    return [];
  }
  const map2 = expectMap2(value, where);
  const watches = [];
  const seen = /* @__PURE__ */ new Set();
  for (const [name, entry] of Object.entries(map2)) {
    const tag = normalizeTag(name);
    const at = `${where}.${name}`;
    if (tag === void 0) {
      throw new ConfigError(`${at}: a tag may contain only letters, digits and _ (at most 64)`);
    }
    if (seen.has(tag)) {
      throw new ConfigError(`${at}: #${tag} is configured twice (tags are case-insensitive)`);
    }
    seen.add(tag);
    watches.push(parseTagWatch(tag, entry ?? {}, at, options));
  }
  return watches;
}
function parseTagWatch(tag, value, where, options = {}) {
  const map2 = expectMap2(value, where);
  if (map2.to !== void 0) {
    const route = typeof map2.to === "string" ? OLD_TAG_TARGETS[map2.to] : void 0;
    throw new ConfigError(
      route !== void 0 ? `${where}: to: ${map2.to} is now route: ${route}` : `${where}: to: is now route: (agent, delegate or triage)`
    );
  }
  rejectUnknownKeys(
    map2,
    options.files === true ? [...TAG_KEYS, ...TAG_FILE_KEYS] : TAG_KEYS,
    where
  );
  const readInstructions = /* @__PURE__ */ __name((file, at) => {
    const resolved = resolvePath(file, at, options.baseDir);
    try {
      return readFileSync(resolved, "utf8");
    } catch (error) {
      throw new ConfigError(`${at}: cannot read ${resolved}: ${error.message}`);
    }
  }, "readInstructions");
  const watch2 = { tag, from: "all" };
  if (map2.route !== void 0 || map2.session !== void 0 || map2.role !== void 0) {
    const spec = looseRouteSpecOf(map2, where, {
      allowed: TAG_ROUTES,
      default: "agent",
      refused: {
        deterministic: "a tag has no fixed answer; leave route out to only keep tagged messages"
      },
      readInstructions
    });
    watch2.route = spec.route;
    const definition = looseRouteDefinition(spec);
    if (definition?.instructions !== void 0) {
      watch2.instructions = definition.instructions;
    }
    if (definition?.model !== void 0) {
      watch2.model = definition.model;
    }
    Object.assign(watch2, routeNames(spec));
  } else {
    const given = ["instructions", "instructions-file", "model", "triage", "delegate"].find(
      (key) => map2[key] !== void 0
    );
    if (given !== void 0) {
      throw new ConfigError(`${where}.${given} needs route: triage or route: delegate`);
    }
  }
  if (map2.from !== void 0) {
    if (typeof map2.from !== "string" || !TAG_FROM.includes(map2.from)) {
      throw new ConfigError(`${where}.from must be one of ${TAG_FROM.join(", ")}`);
    }
    watch2.from = map2.from;
  }
  if (map2.chats !== void 0) {
    if (!Array.isArray(map2.chats) || map2.chats.length === 0 || !map2.chats.every((chat) => typeof chat === "number" && Number.isSafeInteger(chat))) {
      throw new ConfigError(`${where}.chats must be a non-empty list of numeric chat ids`);
    }
    watch2.chats = [...new Set(map2.chats)];
  }
  if (map2.retention !== void 0) {
    watch2.retention = map2.retention === "forever" ? "forever" : parseDuration(map2.retention, `${where}.retention`);
  }
  if (map2.priority !== void 0) {
    if (typeof map2.priority !== "number" || !Number.isSafeInteger(map2.priority)) {
      throw new ConfigError(`${where}.priority must be a whole number`);
    }
    watch2.priority = map2.priority;
  }
  if (map2.stranger !== void 0) {
    watch2.stranger = parseTagStranger(map2.stranger, `${where}.stranger`, readInstructions);
  }
  if (map2.actions !== void 0) {
    if (watch2.chats === void 0) {
      throw new ConfigError(
        `${where}.actions needs chats: a topic id belongs to a group, so list the group`
      );
    }
    watch2.actions = parseTagActions(map2.actions, `${where}.actions`);
  }
  return watch2;
}
function routeKeysOf(map2) {
  const spec = {};
  for (const key of ROUTE_SPEC_KEYS) {
    if (map2[key] !== void 0) {
      spec[key] = map2[key];
    }
  }
  return spec;
}
function asConfigError(parse5) {
  try {
    return parse5();
  } catch (error) {
    if (error instanceof RouteError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
}
function looseRouteSpecOf(map2, where, options) {
  return asConfigError(() => parseLooseRouteSpec(routeKeysOf(map2), where, options));
}
function parseTagStranger(value, where, readInstructions) {
  if (value === "off") {
    return {};
  }
  const map2 = expectMap2(value, where);
  if (map2.to !== void 0) {
    throw new ConfigError(`${where}: to: is now route: (only triage for strangers)`);
  }
  rejectUnknownKeys(map2, [...ROUTE_SPEC_KEYS], where);
  const spec = looseRouteSpecOf(map2, where, {
    allowed: ["triage"],
    default: "triage",
    refused: {
      agent: "strangers never reach the main session",
      delegate: "not yet for strangers: their helper would need narrower tools than the delegate has",
      deterministic: "a tag has no fixed answer; use stranger: off to only keep the messages"
    },
    readInstructions
  });
  const definition = looseRouteDefinition(spec);
  return {
    route: "triage",
    ...definition?.instructions !== void 0 && { instructions: definition.instructions },
    ...definition?.model !== void 0 && { model: definition.model },
    ...routeNames(spec)
  };
}
function parseTagActions(value, where) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["move-to-topic", "moved-note"], where);
  const topic = map2["move-to-topic"];
  if (typeof topic !== "number" || !Number.isSafeInteger(topic) || topic <= 0) {
    throw new ConfigError(`${where}.move-to-topic must be a forum topic's thread id`);
  }
  const note2 = map2["moved-note"] ?? "ephemeral";
  if (typeof note2 !== "string" || !MOVED_NOTES.includes(note2)) {
    throw new ConfigError(`${where}.moved-note must be one of ${MOVED_NOTES.join(", ")}`);
  }
  return { moveToTopic: topic, movedNote: note2 };
}
function parseAlerts(value, where) {
  if (value === void 0 || value === true) {
    return DEFAULT_ALERTS;
  }
  if (value === false) {
    return {
      ...DEFAULT_ALERTS,
      kinds: { polling: false, "telegram-errors": false, transcription: false, store: false }
    };
  }
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["cooldown", "via", ...ALERT_KINDS], where);
  const via = map2.via;
  if (via !== void 0 && (typeof via !== "string" || via.trim() === "")) {
    throw new ConfigError(`${where}.via must be the name of another configured bot`);
  }
  const kinds = { ...DEFAULT_ALERTS.kinds };
  for (const kind of ALERT_KINDS) {
    const on = map2[kind];
    if (on === void 0) {
      continue;
    }
    if (typeof on !== "boolean") {
      throw new ConfigError(`${where}.${kind} must be true or false`);
    }
    kinds[kind] = on;
  }
  return {
    kinds,
    cooldownMs: map2.cooldown === void 0 ? DEFAULT_ALERTS.cooldownMs : parseShortDuration(map2.cooldown, `${where}.cooldown`),
    ...typeof via === "string" && { via: via.trim().replace(/^@/, "") }
  };
}
function parseSecretary(value, where) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(
    map2,
    ["role", "chats", "default", "retention", "deletions", "refusal", "exclude"],
    where
  );
  const deletions = map2.deletions ?? "record";
  if (deletions !== "record" && deletions !== "notify") {
    throw new ConfigError(`${where}.deletions must be record or notify`);
  }
  const refusal = map2.refusal ?? DEFAULT_SECRETARY_REFUSAL;
  if (typeof refusal !== "string" || refusal.trim() === "") {
    throw new ConfigError(`${where}.refusal must be a non-empty text`);
  }
  const role = map2.role ?? DEFAULT_SECRETARY_ROLE;
  if (typeof role !== "string" || !/^[a-z][a-z0-9-]*$/.test(role)) {
    throw new ConfigError(`${where}.role must be a role name (lowercase letters, digits and -)`);
  }
  const list3 = map2.chats ?? [];
  if (!Array.isArray(list3)) {
    throw new ConfigError(
      `${where}.chats must be a list of user ids, @usernames or { chat, route, reply }`
    );
  }
  const chats = list3.map((entry, index) => {
    const at = `${where}.chats[${index}]`;
    let chat = entry;
    let route = true;
    let reply = false;
    if (entry !== null && typeof entry === "object" && !Array.isArray(entry)) {
      const item = entry;
      rejectUnknownKeys(item, ["chat", "route", "reply"], at);
      chat = item.chat;
      const switches = { route: item.route ?? true, reply: item.reply ?? false };
      for (const [key, value2] of Object.entries(switches)) {
        if (typeof value2 !== "boolean") {
          throw new ConfigError(`${at}.${key} must be true or false`);
        }
      }
      route = switches.route;
      reply = switches.reply;
    }
    if (typeof chat === "number" && Number.isSafeInteger(chat) && chat > 0) {
      return { id: chat, route, reply };
    }
    if (typeof chat === "string" && /^@[A-Za-z0-9_]{3,64}$/.test(chat)) {
      return { username: chat.slice(1).toLowerCase(), route, reply };
    }
    throw new ConfigError(`${at}: a chat is a user id (a positive number) or an @username`);
  });
  let fallback;
  if (map2.default !== void 0) {
    const item = expectMap2(map2.default, `${where}.default`);
    rejectUnknownKeys(item, ["route", "reply"], `${where}.default`);
    const switches = { route: item.route ?? false, reply: item.reply ?? false };
    for (const [key, value2] of Object.entries(switches)) {
      if (typeof value2 !== "boolean") {
        throw new ConfigError(`${where}.default.${key} must be true or false`);
      }
    }
    fallback = { route: switches.route, reply: switches.reply };
  }
  const retentionMs = map2.retention === void 0 ? void 0 : parseDuration(map2.retention, `${where}.retention`);
  let exclude;
  try {
    exclude = parseExclude(map2.exclude, `${where}.exclude`);
  } catch (error) {
    throw new ConfigError(error.message);
  }
  return {
    role,
    chats,
    ...fallback !== void 0 && { default: fallback },
    deletions,
    refusal,
    ...retentionMs !== void 0 && { retentionMs },
    ...exclude !== void 0 && { exclude }
  };
}
function parsePeerLimits(value, where) {
  if (value === void 0 || value === null) {
    return DEFAULT_PEER_LIMITS;
  }
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["rate-per-minute", "max-chain"], where);
  const count = /* @__PURE__ */ __name((key, fallback) => {
    const n = map2[key];
    if (n === void 0) {
      return fallback;
    }
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) {
      throw new ConfigError(`${where}.${key} must be a positive whole number`);
    }
    return n;
  }, "count");
  return {
    ratePerMinute: count("rate-per-minute", DEFAULT_PEER_LIMITS.ratePerMinute),
    maxChain: count("max-chain", DEFAULT_PEER_LIMITS.maxChain)
  };
}
function parseDms(value, where, baseDir) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, [...DMS_LEVEL_KEYS, "users"], where);
  const base = parseDmsLevel(map2, where, baseDir);
  const users = /* @__PURE__ */ new Map();
  if (map2.users !== void 0 && map2.users !== null) {
    for (const [key, entry] of Object.entries(expectMap2(map2.users, `${where}.users`))) {
      const at = `${where}.users.${key}`;
      const id = Number(key);
      if (!Number.isSafeInteger(id) || id <= 0) {
        throw new ConfigError(`${at}: users are named by their numeric Telegram id`);
      }
      const spec = expectMap2(entry, at);
      rejectUnknownKeys(spec, [...DMS_LEVEL_KEYS], at);
      users.set(id, parseDmsLevel(spec, at, baseDir));
    }
  }
  return { ...base, users };
}
function parseDmsLevel(map2, where, baseDir) {
  const session = asConfigError(() => parseRouteSession(map2.session, where));
  const role = asConfigError(() => parseRouteRole(map2.role, where, map2.session));
  const level = routeNames({
    ...session !== void 0 && { session },
    ...role !== void 0 && { role }
  });
  if (map2.route === void 0) {
    const given = [
      "instructions",
      "instructions-file",
      "model",
      "triage",
      "delegate",
      "response",
      "photo"
    ].find((key) => map2[key] !== void 0);
    if (given !== void 0) {
      throw new ConfigError(`${where}.${given} needs a route`);
    }
    return level;
  }
  const spec = asConfigError(
    () => parseRouteSpec(map2, where, {
      allowed: ROUTES,
      default: "agent",
      readInstructions: /* @__PURE__ */ __name((file, at) => readInstructionsFile(file, at, baseDir), "readInstructions")
    })
  );
  const route = { route: spec.route };
  const definition = spec.route === "triage" || spec.route === "delegate" ? spec[spec.route] : void 0;
  if (definition?.instructions !== void 0) {
    route.instructions = definition.instructions;
  }
  if (definition?.model !== void 0) {
    route.model = definition.model;
  }
  if (spec.route === "deterministic") {
    if (map2.response !== void 0 && (typeof map2.response !== "string" || map2.response.trim() === "")) {
      throw new ConfigError(`${where}.response must be a non-empty text`);
    }
    if (typeof map2.response === "string") {
      route.response = map2.response;
    }
    if (map2.photo !== void 0) {
      route.photo = checkPhoto(map2.photo, `${where}.photo`, baseDir);
    }
    if (route.response === void 0 && route.photo === void 0) {
      throw new ConfigError(`${where}: a deterministic route needs a response or a photo`);
    }
  } else if (map2.response !== void 0 || map2.photo !== void 0) {
    throw new ConfigError(`${where}: response and photo apply only to route deterministic`);
  }
  level.route = route;
  return level;
}
function parseStrangers(value, where) {
  if (value === void 0 || value === null) {
    return DEFAULT_STRANGERS;
  }
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["route", "refusal", "rate-per-hour", "ask-owner", "groups"], where);
  const base = parseStrangerRules(map2, DEFAULT_STRANGERS, where);
  const groups = /* @__PURE__ */ new Map();
  if (map2.groups !== void 0 && map2.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap2(map2.groups, `${where}.groups`))) {
      const chatId2 = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId2) || chatId2 >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap2(entry, at);
      rejectUnknownKeys(rules, ["route", "refusal", "rate-per-hour"], at);
      groups.set(chatId2, parseStrangerRules(rules, base, at));
    }
  }
  return {
    ...base,
    askOwner: optionalBoolean(map2["ask-owner"], `${where}.ask-owner`) ?? DEFAULT_STRANGERS.askOwner,
    groups
  };
}
function parseStrangerRules(map2, fallback, where) {
  const route = map2.route ?? fallback.route;
  if (route === "agent") {
    throw new ConfigError(
      `${where}.route: agent is not allowed (strangers never reach the main session); use refuse or ignore`
    );
  }
  if (route === "triage" || route === "delegate" || route === "deterministic") {
    throw new ConfigError(
      `${where}.route: ${route} is not supported here yet; use refuse (a fixed answer) or ignore, or a tag's stranger: route (triage)`
    );
  }
  if (!STRANGER_ROUTES.includes(route)) {
    throw new ConfigError(`${where}.route must be refuse or ignore`);
  }
  const refusal = map2.refusal ?? fallback.refusal;
  if (refusal !== void 0 && (typeof refusal !== "string" || refusal.trim() === "")) {
    throw new ConfigError(`${where}.refusal must be a non-empty text`);
  }
  const rate = map2["rate-per-hour"] ?? fallback.ratePerHour;
  if (typeof rate !== "number" || !Number.isSafeInteger(rate) || rate <= 0) {
    throw new ConfigError(`${where}.rate-per-hour must be a positive whole number`);
  }
  return {
    route,
    ...refusal !== void 0 && { refusal: refusal.trim() },
    ratePerHour: rate
  };
}
function parseBoosts(value, where) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, [...BOOST_RULE_KEYS, "groups"], where);
  const hasDefault = Object.keys(map2).some((key) => key !== "groups");
  const base = parseBoostRules(map2, void 0, where);
  const groups = /* @__PURE__ */ new Map();
  if (map2.groups !== void 0 && map2.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap2(map2.groups, `${where}.groups`))) {
      const chatId2 = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId2) || chatId2 >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap2(entry, at);
      rejectUnknownKeys(rules, BOOST_RULE_KEYS, at);
      groups.set(chatId2, parseBoostRules(rules, hasDefault ? base : void 0, at));
    }
  }
  return { ...hasDefault && { default: base }, groups };
}
function parseBoostRules(map2, fallback, where) {
  let thanks = fallback?.thanks;
  if ("thanks" in map2) {
    const entry = map2.thanks;
    thanks = entry === "off" || entry === false || entry === null ? void 0 : parseBoostThanks(entry, `${where}.thanks`);
  }
  let notifyOwner = fallback?.notifyOwner ?? false;
  if (map2["notify-owner"] !== void 0) {
    if (typeof map2["notify-owner"] !== "boolean") {
      throw new ConfigError(`${where}.notify-owner must be true or false`);
    }
    notifyOwner = map2["notify-owner"];
  }
  return { ...thanks !== void 0 && { thanks }, notifyOwner };
}
function parseBoostThanks(value, where) {
  const map2 = typeof value === "string" ? { text: value } : expectMap2(value, where);
  rejectUnknownKeys(map2, BOOST_THANKS_KEYS, where);
  const spec = asConfigError(
    () => parseRouteSpec(map2, where, {
      allowed: BOOST_THANKS_ROUTES,
      default: "deterministic",
      refused: {
        agent: "a booster's name is someone else's text; thanks never reach the main session",
        triage: "helper-written thanks are not supported yet",
        delegate: "helper-written thanks are not supported yet"
      },
      readInstructions: /* @__PURE__ */ __name(() => {
        throw new ConfigError(`${where}: thanks take no instructions`);
      }, "readInstructions")
    })
  );
  if (typeof map2.text !== "string" || map2.text.trim() === "") {
    throw new ConfigError(`${where}.text must be a non-empty text`);
  }
  const unknown = unknownPlaceholders(map2.text, BOOST_PLACEHOLDERS);
  if (unknown.length > 0) {
    const known2 = BOOST_PLACEHOLDERS.map((p) => `{${p}}`).join(", ");
    throw new ConfigError(`${where}.text: unknown placeholder {${unknown[0]}}; known: ${known2}`);
  }
  const format = map2.format;
  if (format !== void 0 && format !== "plain" && format !== "markdown" && format !== "html") {
    throw new ConfigError(`${where}.format must be plain, markdown or html`);
  }
  const visibility = map2.visibility ?? "ephemeral";
  if (visibility !== "public" && visibility !== "ephemeral") {
    throw new ConfigError(`${where}.visibility must be public or ephemeral`);
  }
  if (map2.topic !== void 0 && (typeof map2.topic !== "number" || !Number.isSafeInteger(map2.topic) || map2.topic <= 0)) {
    throw new ConfigError(`${where}.topic must be a forum topic's thread id`);
  }
  return {
    ...spec,
    text: map2.text.trim(),
    ...format !== void 0 && { format },
    visibility,
    ...typeof map2.topic === "number" && { topic: map2.topic }
  };
}
function parseWelcome(value, where, baseDir) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, [...WELCOME_LEVELS, ...WELCOME_RULE_KEYS, "groups"], where);
  const hasDefault = Object.keys(map2).some((key) => key !== "groups");
  const base = parseWelcomeRules(map2, void 0, where, baseDir);
  const groups = /* @__PURE__ */ new Map();
  if (map2.groups !== void 0 && map2.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap2(map2.groups, `${where}.groups`))) {
      const chatId2 = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId2) || chatId2 >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap2(entry, at);
      rejectUnknownKeys(rules, [...WELCOME_LEVELS, ...WELCOME_RULE_KEYS], at);
      groups.set(chatId2, parseWelcomeRules(rules, hasDefault ? base : void 0, at, baseDir));
    }
  }
  return { ...hasDefault && { default: base }, groups };
}
function parseWelcomeRules(map2, fallback, where, baseDir) {
  const levels = new Map(fallback?.levels ?? []);
  for (const level of WELCOME_LEVELS) {
    if (!(level in map2)) {
      continue;
    }
    const entry = map2[level];
    if (entry === "off" || entry === false || entry === null) {
      levels.delete(level);
      continue;
    }
    levels.set(level, parseWelcomeAnswer(entry, `${where}.${level}`, baseDir));
  }
  let topic = fallback?.topic;
  if (map2.topic !== void 0) {
    if (typeof map2.topic !== "number" || !Number.isSafeInteger(map2.topic) || map2.topic <= 0) {
      throw new ConfigError(`${where}.topic must be a forum topic's thread id`);
    }
    topic = map2.topic;
  }
  const visibility = parseWelcomeVisibility(map2.visibility, `${where}.visibility`) ?? fallback?.visibility ?? "public";
  let retentionMs = fallback?.retentionMs;
  if (map2.retention !== void 0) {
    retentionMs = parseWelcomeRetention(map2.retention, `${where}.retention`);
  }
  let maxPerMinute = fallback?.maxPerMinute ?? DEFAULT_WELCOME_MAX_PER_MINUTE;
  if (map2["max-per-minute"] !== void 0) {
    const max = map2["max-per-minute"];
    if (typeof max !== "number" || !Number.isSafeInteger(max) || max <= 0) {
      throw new ConfigError(`${where}.max-per-minute must be a positive whole number`);
    }
    maxPerMinute = max;
  }
  return {
    levels,
    ...topic !== void 0 && { topic },
    visibility,
    ...retentionMs !== void 0 && { retentionMs },
    maxPerMinute
  };
}
function parseWelcomeVisibility(value, where) {
  if (value === void 0) {
    return void 0;
  }
  if (value !== "public" && value !== "ephemeral") {
    throw new ConfigError(`${where} must be public or ephemeral`);
  }
  return value;
}
function parseWelcomeRetention(value, where) {
  if (value === "forever") {
    return void 0;
  }
  let ms;
  try {
    ms = parseShortDuration(value, where);
  } catch {
    try {
      ms = parseDuration(value, where);
    } catch {
      throw new ConfigError(
        `${where} must be a duration such as 90s, 10m, 1h or 1d (at most 48h), or forever`
      );
    }
  }
  if (ms > MAX_WELCOME_RETENTION_MS) {
    throw new ConfigError(`${where}: Telegram lets bots delete messages for 48 hours at most`);
  }
  return ms;
}
function parseWelcomePhotos(map2, where, baseDir) {
  if (map2.photo !== void 0 && map2.photos !== void 0) {
    throw new ConfigError(`${where}: set photo or photos, not both`);
  }
  let list3 = [];
  if (map2.photo !== void 0) {
    list3 = [map2.photo];
  } else if (map2.photos !== void 0) {
    if (!Array.isArray(map2.photos) || map2.photos.length === 0) {
      throw new ConfigError(`${where}.photos must be a list of paths`);
    }
    list3 = map2.photos;
  }
  return list3.map((photo, i) => {
    const at = map2.photo !== void 0 ? `${where}.photo` : `${where}.photos[${i}]`;
    const file = resolvePath(photo, at, baseDir);
    let ok = false;
    try {
      ok = statSync(file).isFile();
    } catch {
      ok = false;
    }
    if (!ok) {
      throw new ConfigError(`${at}: ${file} is not a readable file`);
    }
    return file;
  });
}
function parseWelcomeRoute(map2, where, baseDir) {
  try {
    return parseRouteSpec(map2, where, {
      allowed: WELCOME_ROUTES,
      default: "deterministic",
      readInstructions: /* @__PURE__ */ __name((value, at) => readInstructionsFile(value, at, baseDir), "readInstructions")
    });
  } catch (error) {
    if (error instanceof RouteError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
}
function readInstructionsFile(value, where, baseDir) {
  const file = resolvePath(value, where, baseDir);
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    throw new ConfigError(`${where}: cannot read ${file}: ${error.message}`);
  }
}
function parseWelcomeSources(value, level, where, baseDir) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, [...WELCOME_SOURCE_KEYS], where);
  const sources = /* @__PURE__ */ new Map();
  for (const key of WELCOME_SOURCE_KEYS) {
    if (!(key in map2)) {
      continue;
    }
    const entry = map2[key];
    const at = `${where}.${key}`;
    if (entry === "off" || entry === false || entry === null) {
      sources.set(key, "off");
      continue;
    }
    const own = expectMap2(entry, at);
    if ("sources" in own) {
      throw new ConfigError(`${at}: sources cannot be nested`);
    }
    const ownRoute = ROUTE_SPEC_KEYS.some((k) => k in own);
    const inherited = Object.fromEntries(
      Object.entries(level).filter(
        ([k]) => k !== "sources" && !(ownRoute && ROUTE_SPEC_KEYS.includes(k))
      )
    );
    sources.set(key, parseWelcomeAnswer({ ...inherited, ...own }, at, baseDir));
  }
  return sources;
}
function parseWelcomeAnswer(value, where, baseDir) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, WELCOME_ANSWER_KEYS, where);
  const sources = map2.sources === void 0 ? void 0 : parseWelcomeSources(map2.sources, map2, `${where}.sources`, baseDir);
  const spec = parseWelcomeRoute(map2, where, baseDir);
  let text3;
  if (map2.text !== void 0) {
    if (typeof map2.text !== "string" || map2.text.trim() === "") {
      throw new ConfigError(`${where}.text must be a non-empty text`);
    }
    const unknown = unknownPlaceholders(map2.text);
    if (unknown.length > 0) {
      const known2 = WELCOME_PLACEHOLDERS.map((p) => `{${p}}`).join(", ");
      throw new ConfigError(`${where}.text: unknown placeholder {${unknown[0]}}; known: ${known2}`);
    }
    text3 = map2.text.trim();
  }
  const format = map2.format;
  if (format !== void 0 && format !== "plain" && format !== "markdown" && format !== "html") {
    throw new ConfigError(`${where}.format must be plain, markdown or html`);
  }
  const photos = parseWelcomePhotos(map2, where, baseDir);
  const mode = map2.mode ?? "alternate";
  if (mode !== "alternate" && mode !== "album") {
    throw new ConfigError(`${where}.mode must be alternate or album`);
  }
  if (mode === "album" && photos.length > 10) {
    throw new ConfigError(`${where}.photos: an album holds at most 10 pictures`);
  }
  if (spec.route === "deterministic" && text3 === void 0 && photos.length === 0) {
    throw new ConfigError(`${where}: a deterministic welcome needs text or a photo`);
  }
  const visibility = parseWelcomeVisibility(map2.visibility, `${where}.visibility`);
  return {
    ...spec,
    ...text3 !== void 0 && { text: text3 },
    ...format !== void 0 && { format },
    photos,
    photoMode: mode,
    ...visibility !== void 0 && { visibility },
    ...sources !== void 0 && sources.size > 0 && { sources }
  };
}
function parseGuard(value, where, baseDir) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, [...WELCOME_LEVELS, ...GUARD_RULE_KEYS, "groups"], where);
  const hasDefault = Object.keys(map2).some((key) => key !== "groups");
  const base = parseGuardRules(map2, void 0, where, baseDir);
  const groups = /* @__PURE__ */ new Map();
  if (map2.groups !== void 0 && map2.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap2(map2.groups, `${where}.groups`))) {
      const chatId2 = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId2) || chatId2 >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap2(entry, at);
      rejectUnknownKeys(rules, [...WELCOME_LEVELS, ...GUARD_RULE_KEYS], at);
      groups.set(chatId2, parseGuardRules(rules, hasDefault ? base : void 0, at, baseDir));
    }
  }
  return { ...hasDefault && { default: base }, groups };
}
function parseGuardRules(map2, fallback, where, baseDir) {
  const levels = new Map(fallback?.levels ?? []);
  for (const level of WELCOME_LEVELS) {
    if (level in map2) {
      levels.set(level, parseGuardAnswer(map2[level], `${where}.${level}`, baseDir));
    }
  }
  let notifyOwner = fallback?.notifyOwner ?? "queued";
  const notify = map2["notify-owner"];
  if (notify !== void 0) {
    if (notify === false || notify === "off") {
      notifyOwner = "off";
    } else if (notify === true || notify === "queued" || notify === "all") {
      notifyOwner = notify === true ? "queued" : notify;
    } else {
      throw new ConfigError(`${where}.notify-owner must be queued, all or off`);
    }
  }
  let notifySound = fallback?.notifySound ?? false;
  if (map2["notify-sound"] !== void 0) {
    if (typeof map2["notify-sound"] !== "boolean") {
      throw new ConfigError(`${where}.notify-sound must be true or false`);
    }
    notifySound = map2["notify-sound"];
  }
  let maxPerMinute = fallback?.maxPerMinute ?? DEFAULT_GUARD_MAX_PER_MINUTE;
  if (map2["max-per-minute"] !== void 0) {
    const max = map2["max-per-minute"];
    if (typeof max !== "number" || !Number.isSafeInteger(max) || max <= 0) {
      throw new ConfigError(`${where}.max-per-minute must be a positive whole number`);
    }
    maxPerMinute = max;
  }
  return { levels, notifyOwner, notifySound, maxPerMinute };
}
function parseGuardDecision(value, where) {
  if (typeof value !== "string" || !GUARD_DECISIONS.includes(value)) {
    throw new ConfigError(`${where} must be one of ${GUARD_DECISIONS.join(", ")}`);
  }
  return value;
}
function parseGuardAnswer(value, where, baseDir, nested = false) {
  if (typeof value === "string") {
    return { route: "deterministic", decision: parseGuardDecision(value, where) };
  }
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, GUARD_ANSWER_KEYS, where);
  let spec;
  try {
    spec = parseRouteSpec(map2, where, {
      allowed: GUARD_ROUTES,
      default: "deterministic",
      refused: {
        agent: "join requests are answered within seconds and never reach the main session; use triage",
        delegate: "a helper agent is too slow for Telegram's 10-second answer; use triage"
      },
      readInstructions: /* @__PURE__ */ __name((v, at) => readInstructionsFile(v, at, baseDir), "readInstructions")
    });
  } catch (error) {
    if (error instanceof RouteError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
  if (spec.route === "deterministic" && map2.decision === void 0) {
    throw new ConfigError(
      `${where}: a deterministic guard needs a decision (approve, decline or queue)`
    );
  }
  const decision = map2.decision === void 0 ? "queue" : parseGuardDecision(map2.decision, `${where}.decision`);
  let sources;
  if (map2.sources !== void 0) {
    if (nested) {
      throw new ConfigError(`${where}: sources cannot be nested`);
    }
    const own = expectMap2(map2.sources, `${where}.sources`);
    rejectUnknownKeys(own, [...GUARD_SOURCE_KEYS], `${where}.sources`);
    sources = /* @__PURE__ */ new Map();
    for (const key of GUARD_SOURCE_KEYS) {
      if (key in own) {
        sources.set(key, parseGuardAnswer(own[key], `${where}.sources.${key}`, baseDir, true));
      }
    }
  }
  return {
    ...spec,
    decision,
    ...sources !== void 0 && sources.size > 0 && { sources }
  };
}
function parseWatch(value, where, baseDir) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, WATCH_KEYS, where);
  const topics = map2.topics === void 0 || map2.topics === null ? [] : parseTopicWatches(map2.topics, `${where}.topics`, baseDir);
  const all = map2.all === void 0 || map2.all === null ? [] : parseAllWatch(map2.all, `${where}.all`);
  return {
    ...map2.github !== void 0 && map2.github !== null && { github: parseGithubWatch(map2.github, `${where}.github`, baseDir) },
    ...topics.length > 0 && { topics },
    ...all.length > 0 && { all }
  };
}
function parseAllWatch(value, where) {
  const groups = [];
  for (const [chatKey, on] of Object.entries(expectMap2(value, where))) {
    const at = `${where}.${chatKey}`;
    const chatId2 = Number(chatKey);
    if (!Number.isSafeInteger(chatId2) || chatId2 >= 0) {
      throw new ConfigError(`${at}: the group watch is keyed by a group's chat id (negative)`);
    }
    if (typeof on !== "boolean") {
      throw new ConfigError(`${at}: must be true (the owner's @all fans out here) or false`);
    }
    if (on) {
      groups.push(chatId2);
    }
  }
  return groups;
}
function parseTopicWatches(value, where, baseDir) {
  const watches = [];
  for (const [chatKey, topics] of Object.entries(expectMap2(value, where))) {
    const at = `${where}.${chatKey}`;
    const chatId2 = Number(chatKey);
    if (!Number.isSafeInteger(chatId2) || chatId2 >= 0) {
      throw new ConfigError(`${at}: topics are keyed by a group's chat id (negative)`);
    }
    for (const [threadKey, entry] of Object.entries(expectMap2(topics, at))) {
      const entryAt = `${at}.${threadKey}`;
      const threadId = Number(threadKey);
      if (!Number.isSafeInteger(threadId) || threadId <= 0) {
        throw new ConfigError(`${entryAt}: a topic is keyed by its thread id`);
      }
      watches.push(
        parseTopicWatch(chatId2, threadId, entry ?? {}, entryAt, { files: true, baseDir })
      );
    }
  }
  return watches;
}
function parseTopicWatch(chatId2, threadId, value, where, options = {}) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(
    map2,
    options.files === true ? [...TOPIC_WATCH_KEYS, ...TOPIC_WATCH_FILE_KEYS] : TOPIC_WATCH_KEYS,
    where
  );
  const readInstructions = /* @__PURE__ */ __name((file, at) => readInstructionsFile(file, at, options.baseDir), "readInstructions");
  const spec = looseRouteSpecOf(map2, where, {
    allowed: TAG_ROUTES,
    default: "agent",
    refused: {
      deterministic: "a topic's messages have no fixed answer; route them to agent, delegate or triage"
    },
    readInstructions
  });
  const definition = looseRouteDefinition(spec);
  const watch2 = {
    chatId: chatId2,
    threadId,
    route: spec.route,
    from: "all",
    events: [...TOPIC_EVENTS],
    ...definition?.instructions !== void 0 && { instructions: definition.instructions },
    ...definition?.model !== void 0 && { model: definition.model },
    ...routeNames(spec)
  };
  if (map2.from !== void 0) {
    if (typeof map2.from !== "string" || !TAG_FROM.includes(map2.from)) {
      throw new ConfigError(`${where}.from must be one of ${TAG_FROM.join(", ")}`);
    }
    watch2.from = map2.from;
  }
  if (map2.events !== void 0) {
    if (!Array.isArray(map2.events) || map2.events.length === 0) {
      throw new ConfigError(`${where}.events must list events: ${TOPIC_EVENTS.join(", ")}`);
    }
    const events = [];
    for (const event of map2.events) {
      if (!TOPIC_EVENTS.includes(event)) {
        throw new ConfigError(
          `${where}.events: unknown event ${String(event)}; known: ${TOPIC_EVENTS.join(", ")}`
        );
      }
      if (!events.includes(event)) {
        events.push(event);
      }
    }
    watch2.events = events;
  }
  if (map2.stranger !== void 0) {
    watch2.stranger = parseTagStranger(map2.stranger, `${where}.stranger`, readInstructions);
  }
  return watch2;
}
function parseGithubWatch(value, where, baseDir) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, GITHUB_WATCH_KEYS, where);
  const intervalMs = map2.interval === void 0 ? DEFAULT_WATCH_INTERVAL_MS : parseShortDuration(map2.interval, `${where}.interval`);
  if (intervalMs < MIN_WATCH_INTERVAL_MS) {
    throw new ConfigError(`${where}.interval must be at least 1m`);
  }
  const repos2 = [];
  const entries = map2.repos === void 0 ? {} : expectMap2(map2.repos, `${where}.repos`);
  for (const [name, entry] of Object.entries(entries)) {
    const at = `${where}.repos.${name}`;
    if (!REPO_NAME.test(name)) {
      throw new ConfigError(`${at}: repositories are keyed by owner/name`);
    }
    const repo = name.toLowerCase();
    if (repos2.some((watch2) => watch2.repo === repo)) {
      throw new ConfigError(`${at}: ${repo} is listed twice`);
    }
    repos2.push(parseRepoWatch(repo, entry === null ? {} : expectMap2(entry, at), at, baseDir));
  }
  if (repos2.length === 0) {
    throw new ConfigError(`${where}.repos must list at least one owner/name`);
  }
  const budget = map2.budget ?? DEFAULT_GITHUB_BUDGET_PER_HOUR;
  if (typeof budget !== "number" || !Number.isSafeInteger(budget) || budget <= 0 || budget > GITHUB_ANONYMOUS_LIMIT_PER_HOUR) {
    throw new ConfigError(
      `${where}.budget must be a number of requests an hour, 1 to ${GITHUB_ANONYMOUS_LIMIT_PER_HOUR} (GitHub's limit without a token)`
    );
  }
  return { intervalMs, budgetPerHour: budget, repos: repos2 };
}
function parseRepoWatch(repo, map2, where, baseDir) {
  rejectUnknownKeys(map2, REPO_WATCH_KEYS, where);
  const spec = asConfigError(
    () => parseRouteSpec(map2, where, {
      allowed: ["agent", "delegate", "triage", "deterministic"],
      default: "agent",
      readInstructions: /* @__PURE__ */ __name((v, at) => readInstructionsFile(v, at, baseDir), "readInstructions")
    })
  );
  let events = [...DEFAULT_GITHUB_EVENTS];
  let byEvent;
  const isEventMap = map2.events !== null && typeof map2.events === "object" && !Array.isArray(map2.events);
  if (map2.events !== void 0) {
    const listed = isEventMap ? Object.keys(map2.events) : map2.events;
    if (!Array.isArray(map2.events) && !isEventMap || listed.length === 0) {
      throw new ConfigError(
        `${where}.events must list events (or map them to their own routes): ${GITHUB_EVENTS.join(", ")}`
      );
    }
    events = [];
    for (const event of listed) {
      if (!GITHUB_EVENTS.includes(event)) {
        throw new ConfigError(
          `${where}.events: unknown event ${String(event)}; known: ${GITHUB_EVENTS.join(", ")}`
        );
      }
      if (!events.includes(event)) {
        events.push(event);
      }
    }
  }
  if (isEventMap) {
    for (const [event, value] of Object.entries(map2.events)) {
      const at = `${where}.events.${event}`;
      const own = value === null ? {} : expectMap2(value, at);
      if (Object.keys(own).length === 0) {
        continue;
      }
      rejectUnknownKeys(own, EVENT_ROUTE_KEYS, at);
      byEvent ??= {};
      byEvent[event] = parseRepoWatch(
        repo,
        { ...eventRouteBase(map2, own), ...own, events: [event] },
        at,
        baseDir
      );
    }
  }
  const chat = map2.chat;
  if (chat !== void 0 && (typeof chat !== "number" || !Number.isSafeInteger(chat))) {
    throw new ConfigError(`${where}.chat must be a chat id`);
  }
  const topic = map2.topic;
  if (topic !== void 0 && (typeof topic !== "number" || !Number.isSafeInteger(topic) || topic <= 0)) {
    throw new ConfigError(`${where}.topic must be a forum topic's thread id`);
  }
  if (topic !== void 0 && chat === void 0) {
    throw new ConfigError(`${where}.topic needs chat`);
  }
  if (spec.route === "deterministic" && chat === void 0) {
    throw new ConfigError(`${where}: a deterministic watch posts to a chat; set chat`);
  }
  if (spec.route !== "deterministic" && (map2.text !== void 0 || map2.format !== void 0)) {
    throw new ConfigError(`${where}: text and format apply only to route deterministic`);
  }
  const text3 = map2.text ?? DEFAULT_WATCH_TEXT;
  if (typeof text3 !== "string" || text3.trim() === "") {
    throw new ConfigError(`${where}.text must be a non-empty text`);
  }
  const unknown = unknownPlaceholders(text3, WATCH_PLACEHOLDERS);
  if (unknown.length > 0) {
    const known2 = WATCH_PLACEHOLDERS.map((p) => `{${p}}`).join(", ");
    throw new ConfigError(`${where}.text: unknown placeholder {${unknown[0]}}; known: ${known2}`);
  }
  const format = map2.format;
  if (format !== void 0 && format !== "plain" && format !== "markdown" && format !== "html") {
    throw new ConfigError(`${where}.format must be plain, markdown or html`);
  }
  const source = map2.source;
  if (source !== void 0 && source !== "poll" && source !== "webhook") {
    throw new ConfigError(`${where}.source must be poll or webhook`);
  }
  let approveButton;
  if (map2["approve-button"] !== void 0) {
    const at = `${where}.approve-button`;
    const button = expectMap2(map2["approve-button"], at);
    rejectUnknownKeys(button, ["app"], at);
    if (typeof button.app !== "string") {
      throw new ConfigError(`${at}.app must be the id of the app whose GitHub sign-in approves`);
    }
    const refused = checkAppId(button.app);
    if (refused !== void 0) {
      throw new ConfigError(`${at}.app: ${refused}`);
    }
    if (spec.route !== "deterministic") {
      throw new ConfigError(
        `${at}: the button goes under the watch's own post, so the route must be deterministic`
      );
    }
    approveButton = { app: button.app };
  }
  return {
    ...spec,
    repo,
    ...source === "webhook" && { source },
    events,
    ...typeof chat === "number" && { chat },
    ...typeof topic === "number" && { topic },
    text: text3.trim(),
    ...format !== void 0 && { format },
    ...approveButton !== void 0 && { approveButton },
    ...byEvent !== void 0 && { byEvent }
  };
}
function eventRouteBase(entry, own) {
  const base = { ...entry };
  delete base.events;
  const drop = /* @__PURE__ */ __name((keys) => {
    for (const key of keys) {
      delete base[key];
    }
  }, "drop");
  if ("role" in own || "session" in own) {
    drop(["role", "session"]);
  }
  if (ROUTE_DEFINITION_KEYS.some((key) => key in own)) {
    drop(ROUTE_DEFINITION_KEYS);
  }
  if ("chat" in own) {
    drop(["topic"]);
  }
  if ((own.route ?? base.route ?? "agent") !== "deterministic") {
    drop(["text", "format", "approve-button"]);
  }
  return base;
}
function parsePublicUrl(value, where) {
  if (typeof value !== "string" || !/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._~-]+)*$/.test(value.trim())) {
    throw new ConfigError(
      `${where} must be the https URL the tunnel serves the base path as, such as https://example.com/tlc (no trailing slash)`
    );
  }
  return value.trim();
}
function parseWebhooks(value, where) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, WEBHOOKS_KEYS, where);
  const listen = map2.listen ?? "127.0.0.1:8470";
  if (typeof listen !== "string") {
    throw new ConfigError(`${where}.listen must be host:port, such as 127.0.0.1:8470`);
  }
  const match = /^(?:\[([^\]]+)\]|([^:]+)):(\d{1,5})$/.exec(listen.trim());
  const port = match === null ? Number.NaN : Number(match[3]);
  if (match === null || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError(`${where}.listen must be host:port, such as 127.0.0.1:8470`);
  }
  const host = match[1] ?? match[2];
  if (map2.public !== void 0 && typeof map2.public !== "boolean") {
    throw new ConfigError(`${where}.public must be true or false`);
  }
  if (!LOOPBACK_HOSTS.includes(host) && map2.public !== true) {
    throw new ConfigError(
      `${where}.listen: ${host} is not a loopback address; put a tunnel in front of 127.0.0.1, or set public: true to listen there anyway`
    );
  }
  const basePath = map2["base-path"] ?? "";
  if (typeof basePath !== "string" || basePath !== "" && !/^(\/[A-Za-z0-9._~-]+)+$/.test(basePath)) {
    throw new ConfigError(`${where}.base-path must be a path such as /tlc (no trailing slash)`);
  }
  const publicUrl = map2["public-url"] === void 0 || map2["public-url"] === null ? void 0 : parsePublicUrl(map2["public-url"], `${where}.public-url`);
  let github;
  if (map2.github !== void 0 && map2.github !== null) {
    const entry = expectMap2(map2.github, `${where}.github`);
    rejectUnknownKeys(entry, GITHUB_WEBHOOK_KEYS, `${where}.github`);
    const secret = entry.secret;
    const file = entry["secret-file"];
    if (secret === void 0 === (file === void 0)) {
      throw new ConfigError(`${where}.github needs secret or secret-file (one of them)`);
    }
    if (file !== void 0) {
      if (typeof file !== "string" || file.trim() === "") {
        throw new ConfigError(`${where}.github.secret-file must be the path of the secret's file`);
      }
      github = { secretFile: normaliseDir(file.trim(), `${where}.github.secret-file`) };
    } else {
      if (typeof secret !== "string" || secret.trim().length < 16) {
        throw new ConfigError(
          `${where}.github.secret must be the webhook secret set on GitHub, at least 16 characters`
        );
      }
      github = { secret: new Secret(secret.trim()) };
    }
  }
  return {
    host,
    port,
    basePath,
    ...publicUrl !== void 0 && { publicUrl },
    ...github !== void 0 && { github }
  };
}
function parseTelegramBudget(value, where) {
  if (value === false || value === "off") {
    return false;
  }
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["per-chat", "burst"], where);
  let perMinute = DEFAULT_TELEGRAM_BUDGET.perMinute;
  if (map2["per-chat"] !== void 0) {
    const rate = parseRate(map2["per-chat"]);
    if (rate === void 0) {
      throw new ConfigError(`${where}.per-chat must be a rate such as 20/min or 1/s`);
    }
    perMinute = rate.count * 6e4 / rate.windowMs;
  }
  const burst = map2.burst ?? DEFAULT_TELEGRAM_BUDGET.burst;
  if (typeof burst !== "number" || !Number.isSafeInteger(burst) || burst < 1 || burst > 100) {
    throw new ConfigError(`${where}.burst must be a whole number from 1 to 100`);
  }
  return { perMinute, burst };
}
function parseTelegramSettings(value, where) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["updates", "api-root", "budget"], where);
  const updates = map2.updates ?? "poll";
  if (updates !== "poll" && updates !== "webhook") {
    throw new ConfigError(
      `${where}.updates must be poll (the long poll, the default) or webhook (Telegram delivers to the webhook listener)`
    );
  }
  const apiRoot = map2["api-root"] === void 0 || map2["api-root"] === null ? void 0 : parseApiRoot(map2["api-root"], `${where}.api-root`);
  const budget = map2.budget === void 0 || map2.budget === null ? void 0 : parseTelegramBudget(map2.budget, `${where}.budget`);
  return {
    updates,
    ...apiRoot !== void 0 && apiRoot !== DEFAULT_API_ROOT && { apiRoot },
    ...budget !== void 0 && { budget }
  };
}
function parseApiRoot(value, where) {
  const text3 = typeof value === "string" ? value.trim() : void 0;
  const match = text3 === void 0 ? null : /^(https?):\/\/([A-Za-z0-9.-]+|\[::1\])(:\d{1,5})?((?:\/[A-Za-z0-9._~-]+)*)$/.exec(text3);
  const segments = match?.[4]?.split("/").slice(1) ?? [];
  const port = match?.[3] === void 0 ? void 0 : Number(match[3].slice(1));
  if (text3 === void 0 || match === null || segments.some((segment) => segment === "." || segment === "..") || port !== void 0 && (port < 1 || port > 65535)) {
    throw new ConfigError(
      `${where} must be the Bot API's root URL, such as https://router.example.com or http://127.0.0.1:8481 (https, or http to this machine only; no user, query or trailing slash)`
    );
  }
  const host = match[2].toLowerCase();
  if (match[1] === "http" && !isLoopbackHost(host)) {
    throw new ConfigError(
      `${where}: http only to this machine (127.0.0.1, ::1 or localhost, such as an SSH tunnel's end); the bot's key is sent with every call, so use https anywhere else`
    );
  }
  return text3;
}
function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.includes(host) || host === "[::1]" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}
function parseRelayLimits(value, where) {
  const limits = { ...DEFAULT_RELAY_LIMITS };
  if (value === void 0 || value === null) {
    return limits;
  }
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, RELAY_KEYS, where);
  const size = /* @__PURE__ */ __name((key, max) => {
    if (map2[key] === void 0) {
      return void 0;
    }
    const bytes = parseBytes(map2[key]);
    if (bytes === void 0 || bytes < 1 || bytes > max) {
      throw new ConfigError(`${where}.${key} must be a size such as 16KiB (at most ${max} bytes)`);
    }
    return bytes;
  }, "size");
  const count = /* @__PURE__ */ __name((key, max) => {
    const raw = map2[key];
    if (raw === void 0) {
      return void 0;
    }
    if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 1 || raw > max) {
      throw new ConfigError(`${where}.${key} must be a whole number from 1 to ${max}`);
    }
    return raw;
  }, "count");
  const time = /* @__PURE__ */ __name((key) => map2[key] === void 0 ? void 0 : parseShortDuration(map2[key], `${where}.${key}`), "time");
  const set = /* @__PURE__ */ __name((key, read) => {
    if (read !== void 0) {
      limits[key] = read;
    }
  }, "set");
  set("maxMessageBytes", size("max-message", 1024 * 1024));
  set("rate", count("rate", 1e4));
  set("burst", count("burst", 1e5));
  set("sendBufferBytes", size("send-buffer", 64 * 1024 * 1024));
  set("connectionsPerGroup", count("connections-per-group", 1e4));
  set("socketsPerPerson", count("sockets-per-person", 1e3));
  set("groupsPerSocket", count("groups-per-socket", 1e3));
  set("ticketTtlMs", time("ticket-ttl"));
  set("admitTimeoutMs", time("admit-timeout"));
  set("admissionsPerMinute", count("admissions-per-minute", 1e5));
  set("appBytesPerSecond", size("app-bytes-per-second", 1024 * 1024 * 1024));
  set("botBytesPerSecond", size("bot-bytes-per-second", 1024 * 1024 * 1024));
  if (limits.burst < 1 || limits.sendBufferBytes < limits.maxMessageBytes) {
    throw new ConfigError(`${where}.send-buffer must be at least max-message`);
  }
  return limits;
}
function parseLinksConfig(value, where) {
  if (value === void 0 || value === null) {
    return {};
  }
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, LINKS_KEYS, where);
  const config = {};
  if (map2["upload-max-size"] !== void 0) {
    const bytes = parseBytes(map2["upload-max-size"]);
    if (bytes === void 0 || bytes > MAX_UPLOAD_MAX_BYTES) {
      throw new ConfigError(`${where}.upload-max-size must be a size such as 2GiB (at most 20GiB)`);
    }
    config.uploadMaxBytes = bytes;
  }
  if (map2["keep-uploads"] !== void 0) {
    config.keepUploadsMs = parseDuration(map2["keep-uploads"], `${where}.keep-uploads`);
  }
  const folders = map2["secret-folders"];
  if (folders !== void 0 && folders !== null) {
    if (!Array.isArray(folders)) {
      throw new ConfigError(`${where}.secret-folders must be a list of folders`);
    }
    config.secretFolders = folders.map((entry, index) => {
      const resolved = resolvePath(entry, `${where}.secret-folders[${index}]`, void 0);
      if (resolved === "/") {
        throw new ConfigError(`${where}.secret-folders[${index}] can't be the root folder`);
      }
      return resolved;
    });
  }
  return config;
}
function parsePermanentManifest(value, at) {
  const patch = expectMap2(value, at);
  for (const key of Object.keys(patch)) {
    if (PERMANENT_OWN_FIELDS.includes(key)) {
      throw new ConfigError(`${at}.${key}: set it on the permanent app itself, not in manifest:`);
    }
  }
  return patch;
}
function parsePermanentFiles(value, at) {
  const map2 = expectMap2(value, at);
  const files = {};
  for (const [name, content] of Object.entries(map2)) {
    const why = checkFilePath(name);
    if (why !== void 0) {
      throw new ConfigError(`${at}: ${why}`);
    }
    if (!name.endsWith(".json")) {
      throw new ConfigError(`${at}: ${name}: the config supplies JSON files only (name.json)`);
    }
    if (name === "app.json") {
      throw new ConfigError(`${at}: app.json is the manifest; change it with manifest:`);
    }
    if (content === void 0 || content === null) {
      throw new ConfigError(`${at}.${name} must be the file's JSON value`);
    }
    files[name] = `${JSON.stringify(content, null, 2)}
`;
  }
  return files;
}
function parseApps2(value, where, baseDir) {
  const map2 = expectMap2(value, where);
  dropStorageBytes(map2, where);
  rejectUnknownKeys(map2, APPS_KEYS, where);
  const publicUrl = parsePublicUrl(map2["public-url"], `${where}.public-url`);
  const maxApps = map2["max-apps"] ?? DEFAULT_MAX_APPS;
  if (typeof maxApps !== "number" || !Number.isSafeInteger(maxApps) || maxApps < 1 || maxApps > 500) {
    throw new ConfigError(`${where}.max-apps must be a number from 1 to 500`);
  }
  const maxAppBytes = map2["max-app-bytes"] === void 0 ? DEFAULT_MAX_APP_BYTES : parseBytes(map2["max-app-bytes"]);
  if (maxAppBytes === void 0 || maxAppBytes > 512 * 1024 * 1024) {
    throw new ConfigError(`${where}.max-app-bytes must be a size such as 20MiB (at most 512MiB)`);
  }
  const unusedAfterMs = map2["unused-after"] === void 0 ? DEFAULT_UNUSED_AFTER_MS : parseDuration(map2["unused-after"], `${where}.unused-after`);
  if (unusedAfterMs < 2 * DAY_MS) {
    throw new ConfigError(`${where}.unused-after must be at least 2d`);
  }
  const directLink = map2["direct-link"];
  if (directLink !== void 0 && directLink !== null && (typeof directLink !== "string" || !isDirectLink(directLink))) {
    throw new ConfigError(
      `${where}.direct-link must be main-app (the bot's main Mini App) or the short name of a Mini App from BotFather's /newapp (3-30 of A-Z, a-z, 0-9 and _)`
    );
  }
  const accessLog = map2["access-log"] ?? "info";
  if (accessLog !== "info" && accessLog !== "debug" && accessLog !== "off") {
    throw new ConfigError(`${where}.access-log must be info, debug or off`);
  }
  const permanent = [];
  if (map2.permanent !== void 0 && map2.permanent !== null) {
    for (const [id, raw] of Object.entries(expectMap2(map2.permanent, `${where}.permanent`))) {
      const at = `${where}.permanent.${id}`;
      const why = checkAppId(id);
      if (why !== void 0) {
        throw new ConfigError(`${at}: ${why}`);
      }
      const entry = expectMap2(raw, at);
      rejectUnknownKeys(entry, PERMANENT_APP_KEYS, at);
      const mount = entry.mount;
      if (typeof mount !== "string") {
        throw new ConfigError(`${at}.mount must be a path such as /board/`);
      }
      const bad = checkMount(mount);
      if (bad !== void 0) {
        throw new ConfigError(`${at}: ${bad}`);
      }
      const clash = permanent.find((other) => mountsOverlap(other.mount, mount));
      if (clash !== void 0) {
        throw new ConfigError(
          `${at}: mount ${mount} nests with ${clash.mount} of permanent app ${clash.id}`
        );
      }
      if (typeof entry.dir !== "string" || entry.dir.trim() === "") {
        throw new ConfigError(`${at}.dir must be the app's folder`);
      }
      const title = entry.title;
      if (title !== void 0 && (typeof title !== "string" || title.trim() === "" || title.length > 64)) {
        throw new ConfigError(`${at}.title must be 1-64 characters`);
      }
      const access = parseAccess(entry.access);
      if (typeof access === "object" && "error" in access) {
        throw new ConfigError(`${at}: ${access.error}`);
      }
      const manifest = entry.manifest === void 0 || entry.manifest === null ? void 0 : parsePermanentManifest(entry.manifest, `${at}.manifest`);
      const files = entry.files === void 0 || entry.files === null ? void 0 : parsePermanentFiles(entry.files, `${at}.files`);
      permanent.push({
        id,
        mount,
        dir: resolvePath(entry.dir, `${at}.dir`, baseDir),
        ...typeof title === "string" && { title: title.trim() },
        access,
        ...manifest !== void 0 && { manifest },
        ...files !== void 0 && { files }
      });
    }
  }
  return {
    publicUrl,
    maxApps,
    maxAppBytes,
    unusedAfterMs,
    ...typeof directLink === "string" && { directLink },
    permanent,
    ...map2.links !== void 0 && map2.links !== null && { links: parseLinksConfig(map2.links, `${where}.links`) },
    relay: parseRelayLimits(map2.relay, `${where}.relay`),
    ...map2["telegram-login"] !== void 0 && map2["telegram-login"] !== null && {
      telegramLogin: parseTelegramLogin(
        map2["telegram-login"],
        `${where}.telegram-login`,
        baseDir
      )
    },
    accessLog
  };
}
function parseTelegramLogin(value, where, baseDir) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, TELEGRAM_LOGIN_KEYS, where);
  return {
    clientSecretFile: resolvePath(
      map2["client-secret-file"],
      `${where}.client-secret-file`,
      baseDir
    )
  };
}
function checkWebhookListeners(bots, source) {
  const seen = /* @__PURE__ */ new Map();
  for (const bot of bots.values()) {
    if (bot.webhooks === void 0) {
      continue;
    }
    const other = seen.get(String(bot.webhooks.port));
    if (other !== void 0) {
      throw new ConfigError(
        `${source}: webhooks of ${other} and ${bot.name} both listen on port ${bot.webhooks.port}; one bot hosts the listener`
      );
    }
    seen.set(String(bot.webhooks.port), bot.name);
  }
}
function checkGithubBudget(bots, source) {
  let total = 0;
  let budget = GITHUB_ANONYMOUS_LIMIT_PER_HOUR;
  const users = [];
  for (const bot of bots.values()) {
    const github = bot.watch?.github;
    if (github === void 0) {
      continue;
    }
    total += githubRequestsPerHour(github);
    budget = Math.min(budget, github.budgetPerHour);
    users.push(
      `${bot.name}: ${github.repos.length} repo(s) every ${github.intervalMs / 6e4} min`
    );
  }
  if (total > budget) {
    throw new ConfigError(
      `${source}: watch.github would make ${Math.ceil(total)} requests an hour (${users.join("; ")}); GitHub allows 60 an hour without a token, shared by every bot on this machine, and the budget is ${budget}: poll fewer repositories or less often, or raise watch.github.budget (at most 60)`
    );
  }
}
function parseStatusMessage(value, where) {
  if (value === void 0 || value === null || value === true) {
    return DEFAULT_STATUS_MESSAGE;
  }
  if (value === false) {
    return { ...DEFAULT_STATUS_MESSAGE, enabled: false };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be true, false, or a map with pin and disconnected-after`);
  }
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["enabled", "pin", "disconnected-after"], where);
  const after = map2["disconnected-after"];
  return {
    enabled: optionalBoolean(map2.enabled, `${where}.enabled`) ?? true,
    pin: optionalBoolean(map2.pin, `${where}.pin`) ?? DEFAULT_STATUS_MESSAGE.pin,
    disconnectedAfterMs: after === void 0 ? DEFAULT_STATUS_MESSAGE.disconnectedAfterMs : after === 0 || after === "0" || after === false || after === "off" ? 0 : parseShortDuration(after, `${where}.disconnected-after`)
  };
}
function parseDeliverEdits(value, where) {
  if (value === void 0 || value === null || value === false) {
    return void 0;
  }
  if (value === true) {
    return DEFAULT_DELIVER_EDITS;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be true, false, or a map with debounce and model`);
  }
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["enabled", "debounce", "model"], where);
  if (optionalBoolean(map2.enabled, `${where}.enabled`) === false) {
    return void 0;
  }
  const model = map2.model;
  if (model !== void 0 && (typeof model !== "string" || model.trim() === "")) {
    throw new ConfigError(`${where}.model must be a model name, such as haiku`);
  }
  return {
    debounceMs: map2.debounce === void 0 ? DEFAULT_DELIVER_EDITS.debounceMs : parseShortDuration(map2.debounce, `${where}.debounce`),
    model: typeof model === "string" ? model.trim() : DEFAULT_DELIVER_EDITS.model
  };
}
function parseStaleAfter(value, where) {
  if (value === 0 || value === "0" || value === false || value === "off") {
    return 0;
  }
  return parseShortDuration(value, where);
}
function parseTranscribe(value, where, baseDir) {
  const map2 = value === null ? {} : expectMap2(value, where);
  rejectUnknownKeys(map2, ["command", ...MANAGED_KEYS, ...BEHAVIOUR_KEYS], where);
  const behaviour = {
    ...map2.auto !== void 0 && map2.auto !== false && { autoMaxMs: parseShortDuration(map2.auto, `${where}.auto`) },
    videoNotes: optionalBoolean(map2["video-notes"], `${where}.video-notes`) ?? false,
    maxDurationMs: map2["max-duration"] === void 0 ? DEFAULT_TRANSCRIBE_MAX_DURATION_MS : parseShortDuration(map2["max-duration"], `${where}.max-duration`),
    timeoutMs: map2.timeout === void 0 ? DEFAULT_TRANSCRIBE_TIMEOUT_MS : parseShortDuration(map2.timeout, `${where}.timeout`)
  };
  if (map2.command !== void 0) {
    const managed = MANAGED_KEYS.filter((key) => map2[key] !== void 0);
    if (managed.length > 0) {
      throw new ConfigError(
        `${where}: command replaces the managed environment; drop ${managed.join(", ")}`
      );
    }
    const command2 = map2.command;
    if (!Array.isArray(command2) || command2.length === 0 || !command2.every((arg) => typeof arg === "string" && arg !== "")) {
      throw new ConfigError(`${where}.command must be a list: the program, then its arguments`);
    }
    if (!command2.some((arg) => arg.includes("{input}"))) {
      throw new ConfigError(`${where}.command must pass the audio file as {input}`);
    }
    const [program, ...args] = command2;
    return { kind: "command", command: [expandHome(program), ...args], ...behaviour };
  }
  const venv = map2.venv ?? DEFAULT_TRANSCRIBE_VENV;
  if (typeof venv !== "string" || venv.trim() === "") {
    throw new ConfigError(`${where}.venv must be a folder`);
  }
  const model = map2.model ?? DEFAULT_TRANSCRIBE_MODEL;
  if (typeof model !== "string" || !/^[\w./-]{1,200}$/.test(model)) {
    throw new ConfigError(`${where}.model must be a model name such as large-v3-turbo or small`);
  }
  const device = map2.device ?? "auto";
  if (device !== "auto" && device !== "cuda" && device !== "cpu") {
    throw new ConfigError(`${where}.device must be auto, cuda or cpu`);
  }
  const gpu = map2["gpu-libraries"] ?? "auto";
  if (gpu !== "auto" && typeof gpu !== "boolean") {
    throw new ConfigError(`${where}.gpu-libraries must be auto, true or false`);
  }
  const language = map2.language;
  if (language !== void 0 && (typeof language !== "string" || !/^[a-z]{2,3}$/.test(language))) {
    throw new ConfigError(`${where}.language must be a language code such as ru or en`);
  }
  return {
    kind: "managed",
    venv: resolvePath(venv, `${where}.venv`, baseDir),
    model,
    device,
    gpuLibraries: gpu,
    ...typeof language === "string" && { language },
    ...behaviour
  };
}
function optionalBoolean(value, where) {
  if (value !== void 0 && typeof value !== "boolean") {
    throw new ConfigError(`${where} must be true or false`);
  }
  return value;
}
function expandHome(file) {
  return file === "~" || file.startsWith("~/") ? path3.join(homedir(), file.slice(1)) : file;
}
function expectBot(value, bots, invalidBots, where) {
  if (typeof value !== "string" || !(bots.has(value) || invalidBots.has(value))) {
    throw new ConfigError(`${where} must name a bot configured under telegram`);
  }
}
function resolvePath(value, where, baseDir) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${where} must be a path`);
  }
  const expanded = expandHome(value.trim());
  if (path3.isAbsolute(expanded)) {
    return path3.resolve(expanded);
  }
  if (baseDir === void 0) {
    throw new ConfigError(`${where}: paths must be absolute or start with ~/`);
  }
  return path3.resolve(baseDir, expanded);
}
function refuseRenamedKeys(map2, keys, where) {
  for (const key of keys) {
    if (Object.hasOwn(map2, key)) {
      throw new ConfigError(
        `${where}: ${key}: is now ${RENAMED_KEYS[key]}:; run \`teleclaude migrate\` to rewrite the config files`
      );
    }
  }
}
function parseRoles(value, where, baseDir) {
  const map2 = expectMap2(value, where);
  const defined = /* @__PURE__ */ new Map([[FRONT_DESK_ROLE, FRONT_DESK_DEFINITION]]);
  for (const [name, entry] of Object.entries(map2)) {
    if (name === "default") {
      continue;
    }
    const at = `${where}.${name}`;
    if (name === GENERIC_ROLE) {
      throw new ConfigError(`${at}: generic means no role; it cannot be defined`);
    }
    if (!ROLE_NAME.test(name)) {
      throw new ConfigError(
        `${at}: a role's name has lowercase letters, digits and dashes, starting with a letter (up to 32)`
      );
    }
    const builtIn = name === FRONT_DESK_ROLE;
    const fields = entry === null ? {} : expectMap2(entry, at);
    rejectUnknownKeys(
      fields,
      [
        "dispatch",
        "offline",
        "pick",
        "instructions",
        "instructions-file",
        "tools",
        "require",
        "prefer",
        "response",
        "claim-expiry",
        "settings",
        "github-app",
        "instructions-from"
      ],
      at
    );
    const dispatch = fields.dispatch ?? (builtIn ? FRONT_DESK_DEFINITION.dispatch : void 0);
    if (dispatch === void 0) {
      throw new ConfigError(`${at}: dispatch is required (${ROLE_DISPATCHES.join(", ")})`);
    }
    if (typeof dispatch !== "string" || !ROLE_DISPATCHES.includes(dispatch)) {
      throw new ConfigError(`${at}: dispatch must be one of ${ROLE_DISPATCHES.join(", ")}`);
    }
    const response = fields.response;
    if (response !== void 0 && response !== null && (typeof response !== "string" || !ROLE_RESPONSES.includes(response))) {
      throw new ConfigError(`${at}: response must be ${ROLE_RESPONSES.join(", ")}`);
    }
    const claimExpiryValue = fields["claim-expiry"];
    if (claimExpiryValue !== void 0 && claimExpiryValue !== null && response !== "one") {
      throw new ConfigError(`${at}.claim-expiry: only a role with response: one has one`);
    }
    const claimExpiry = claimExpiryValue === void 0 || claimExpiryValue === null ? void 0 : parseShortDuration(claimExpiryValue, `${at}.claim-expiry`);
    const offline = fields.offline;
    if (offline !== void 0 && (typeof offline !== "string" || !ROLE_OFFLINES.includes(offline))) {
      throw new ConfigError(`${at}: offline must be ${ROLE_OFFLINES.join(" or ")}`);
    }
    const pick = fields.pick === void 0 ? void 0 : parseRolePick(fields.pick, `${at}.pick`, baseDir);
    if (pick !== void 0 && dispatch !== "pick") {
      throw new ConfigError(`${at}.pick: only a role with dispatch: pick has one`);
    }
    const instructions = parseInstructionsSource(fields, at, baseDir);
    const tools = fields.tools === void 0 || fields.tools === null ? void 0 : parseRoleTools(fields.tools, `${at}.tools`);
    const conditions = /* @__PURE__ */ __name((key) => {
      const given = fields[key];
      if (given === void 0 || given === null) {
        return void 0;
      }
      try {
        return parseFilter(given, `${at}.${key}`);
      } catch (error) {
        throw new ConfigError(error.message);
      }
    }, "conditions");
    const require2 = conditions("require");
    const prefer = conditions("prefer");
    const settings = fields.settings;
    if (settings !== void 0 && settings !== null && typeof settings !== "boolean") {
      throw new ConfigError(`${at}.settings must be true or false`);
    }
    const githubApp = fields["github-app"];
    if (githubApp !== void 0 && githubApp !== null && (typeof githubApp !== "string" || !ROLE_GITHUB_APP.test(githubApp.trim()))) {
      throw new ConfigError(
        `${at}.github-app must name one of the bot's GitHub Apps (extensions.github.apps)`
      );
    }
    const instructionsFrom = parseInstructionsFrom(
      fields["instructions-from"],
      `${at}.instructions-from`
    );
    defined.set(name, {
      dispatch,
      ...require2 !== void 0 && { require: require2 },
      ...prefer !== void 0 && { prefer },
      ...response === "collect" && { response: "collect" },
      ...response === "one" && { response: "one" },
      ...claimExpiry !== void 0 && { claimExpiry },
      ...offline !== void 0 && { offline },
      ...pick !== void 0 && { pick },
      ...instructions !== void 0 && { instructions },
      ...tools !== void 0 && { tools },
      ...settings === true && { settings: true },
      ...typeof githubApp === "string" && { githubApp: githubApp.trim() },
      ...instructionsFrom !== void 0 && { instructionsFrom }
    });
  }
  for (const [name, role] of defined) {
    role.instructionsFrom?.forEach((entry, index) => {
      if (entry.role !== GENERIC_ROLE && !defined.has(entry.role)) {
        throw new ConfigError(
          `${where}.${name}.instructions-from[${index}].role: ${entry.role} is not a defined role (generic, ${[...defined.keys()].join(", ")})`
        );
      }
    });
  }
  const fallback = map2.default ?? GENERIC_ROLE;
  if (typeof fallback !== "string") {
    throw new ConfigError(`${where}.default must be a role's name`);
  }
  if (fallback !== GENERIC_ROLE && !defined.has(fallback)) {
    throw new ConfigError(
      `${where}.default: ${fallback} is not a defined role (generic, ${[...defined.keys()].join(", ")})`
    );
  }
  return { default: fallback, defined };
}
function parseInstructionsSource(map2, where, baseDir) {
  const text3 = map2.instructions;
  const file = map2["instructions-file"];
  if (text3 !== void 0 && text3 !== null && file !== void 0 && file !== null) {
    throw new ConfigError(`${where}: give instructions or instructions-file, not both`);
  }
  if (file !== void 0 && file !== null) {
    const resolved = resolvePath(file, `${where}.instructions-file`, baseDir);
    readInstructionsFile(resolved, `${where}.instructions-file`, void 0);
    return { file: resolved };
  }
  if (text3 === void 0 || text3 === null) {
    return void 0;
  }
  if (typeof text3 !== "string" || text3.trim() === "") {
    throw new ConfigError(
      `${where}.instructions must be text (or use instructions-file for a path)`
    );
  }
  return { text: text3.trim() };
}
function parseInstructionsFrom(value, where) {
  if (value === void 0 || value === null) {
    return void 0;
  }
  if (!Array.isArray(value)) {
    throw new ConfigError(
      `${where} must be a list of { role, people, triggered-by } entries (whose messages its holders take as instructions)`
    );
  }
  return value.map((item, index) => {
    const at = `${where}[${index}]`;
    const map2 = expectMap2(item, at);
    const keys = ["role", "people", "triggered-by"];
    for (const key of Object.keys(map2)) {
      if (!keys.includes(key)) {
        throw new ConfigError(`${at}: unknown key "${key}" (expected: ${keys.join(", ")})`);
      }
    }
    const role = map2.role;
    if (typeof role !== "string" || !ROLE_NAME.test(role.trim())) {
      throw new ConfigError(`${at}.role is required: the role the sending session holds`);
    }
    const list3 = /* @__PURE__ */ __name((key, known2, what) => {
      const given = map2[key];
      if (given === void 0 || given === null) {
        return void 0;
      }
      const items = Array.isArray(given) ? given : [given];
      if (items.length === 0) {
        throw new ConfigError(`${at}.${key} must list at least one ${what} (${known2.join(", ")})`);
      }
      return items.map((entry, position) => {
        if (typeof entry !== "string" || !known2.includes(entry.trim())) {
          throw new ConfigError(
            `${at}.${key}[${position}]: ${JSON.stringify(entry)} is not ${what === "access level" ? "an" : "a"} ${what} (${known2.join(", ")})`
          );
        }
        return entry.trim();
      });
    }, "list");
    const people = list3("people", PEOPLE_ACCESS, "access level");
    const triggeredBy = list3("triggered-by", TRIGGER_KINDS, "trigger kind");
    return {
      role: role.trim(),
      ...people !== void 0 && { people },
      ...triggeredBy !== void 0 && { triggeredBy }
    };
  });
}
function parseRoleTools(value, where) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["allow", "deny"], where);
  const rules = /* @__PURE__ */ __name((key) => {
    const list3 = map2[key];
    if (list3 === void 0 || list3 === null) {
      return [];
    }
    if (!Array.isArray(list3)) {
      throw new ConfigError(`${where}.${key} must be a list of tool rules`);
    }
    return list3.map((rule, index) => {
      if (typeof rule !== "string" || !TOOL_RULE.test(rule.trim())) {
        throw new ConfigError(
          `${where}.${key}[${index}] must be a tool rule: a tool name (* matches any characters) with an optional (specifier), as Bash(git push:*)`
        );
      }
      return rule.trim();
    });
  }, "rules");
  return { allow: rules("allow"), deny: rules("deny") };
}
function parseRolePick(value, where, baseDir) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["route", "triage", "instructions", "model", "handler", "limits"], where);
  if (map2.route === void 0) {
    throw new ConfigError(`${where}.route is required: deterministic or triage`);
  }
  const { handler, limits, ...routeFields } = map2;
  if ((handler !== void 0 || limits !== void 0) && map2.route !== "deterministic") {
    throw new ConfigError(`${where}: handler and limits are for route deterministic`);
  }
  if (map2.route === "deterministic" && handler === void 0 && limits !== void 0) {
    throw new ConfigError(`${where}.limits: limits are for a handler`);
  }
  const spec = asConfigError(
    () => parseRouteSpec(routeFields, where, {
      allowed: ["deterministic", "triage"],
      default: "deterministic",
      refused: {
        agent: "a session would have to be chosen first",
        delegate: "a pick needs one answer, not an agent's work"
      },
      readInstructions: /* @__PURE__ */ __name(() => {
        throw new ConfigError(`${where}: give the instructions as text`);
      }, "readInstructions")
    })
  );
  if (spec.route === "deterministic") {
    if (handler === void 0) {
      return { route: "deterministic" };
    }
    if (limits !== void 0 && expectMap2(limits, `${where}.limits`).rate !== void 0) {
      throw new ConfigError(`${where}.limits.rate: a pick runs for each piece of work; no rate`);
    }
    const code = parseCodeCommand({ handler, limits }, where, baseDir);
    const timeout = limits !== void 0 && expectMap2(limits, `${where}.limits`).timeout !== void 0;
    return {
      route: "deterministic",
      handler: {
        ...code,
        access: "owner",
        limits: { ...code.limits, ...timeout ? {} : { timeoutMs: PICK_DEADLINE_MS } }
      }
    };
  }
  const definition = spec.triage;
  return {
    route: "triage",
    instructions: definition.instructions,
    ...definition.model !== void 0 && { model: definition.model }
  };
}
function parseRunnerStall(value, where) {
  if (value === false) {
    return false;
  }
  if (value === true || value === void 0 || value === null) {
    return { ...DEFAULT_RUNNER_STALL };
  }
  const map2 = expectMap2(value, where);
  const keys = ["model", "tool", "quick", "background"];
  rejectUnknownKeys(map2, [...keys], where);
  const out2 = { ...DEFAULT_RUNNER_STALL };
  for (const key of keys) {
    if (map2[key] !== void 0) {
      out2[key] = parseShortDuration(map2[key], `${where}.${key}`);
    }
  }
  return out2;
}
function parseRunner(value, where) {
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(
    map2,
    ["progress", "progress-interval", "typing", "drafts", "updates", "stall", "brief"],
    where
  );
  const progress = map2.progress ?? "line";
  if (typeof progress !== "string" || !RUNNER_PROGRESS.includes(progress)) {
    throw new ConfigError(`${where}.progress must be one of ${RUNNER_PROGRESS.join(", ")}`);
  }
  const progressInterval = map2["progress-interval"] === void 0 ? void 0 : parseShortDuration(map2["progress-interval"], `${where}.progress-interval`);
  const typing = map2.typing ?? true;
  if (typeof typing !== "boolean") {
    throw new ConfigError(`${where}.typing must be true or false`);
  }
  const drafts = map2.drafts ?? true;
  if (typeof drafts !== "boolean") {
    throw new ConfigError(`${where}.drafts must be true or false`);
  }
  const given = map2.updates ?? true;
  if (typeof given !== "boolean" && !(typeof given === "string" && RELEASE_MODES.includes(given))) {
    throw new ConfigError(`${where}.updates must be true, false, ${RELEASE_MODES.join(", ")}`);
  }
  const updates = given !== false;
  const releases = typeof given === "string" ? given : "manual";
  const stall = parseRunnerStall(map2.stall, `${where}.stall`);
  const brief = map2.brief ?? false;
  if (typeof brief !== "boolean") {
    throw new ConfigError(`${where}.brief must be true or false`);
  }
  return {
    progress,
    ...progressInterval !== void 0 && { progressIntervalMs: progressInterval },
    ...!typing && { typing: false },
    drafts,
    updates,
    releases,
    stall,
    ...brief && { brief: true }
  };
}
function readSettingsFile(file) {
  return readFileSync(file, "utf8");
}
function withSettings(entry, where, source, read) {
  const { settings, ...own } = entry;
  if (settings === void 0) {
    return { bot: own, keys: /* @__PURE__ */ new Set() };
  }
  const at = `${where}.settings`;
  if (typeof settings !== "string" || settings.trim() === "") {
    throw new ConfigError(`${at} must be the path of a settings file`);
  }
  const file = resolvePath(
    settings,
    at,
    path3.isAbsolute(source) ? path3.dirname(source) : void 0
  );
  let text3;
  try {
    text3 = read(file);
  } catch (error) {
    throw new ConfigError(`${at}: cannot read ${file}: ${error.message}`);
  }
  let raw;
  try {
    raw = (0, import_yaml4.parse)(text3);
  } catch (error) {
    const line = error.linePos?.[0]?.line;
    throw new ConfigError(`${file}: invalid YAML${line === void 0 ? "" : ` at line ${line}`}`);
  }
  const values = raw === null || raw === void 0 ? {} : expectMap2(raw, file);
  for (const key of Object.keys(values)) {
    if (SECRET_BOT_KEYS.includes(key)) {
      throw new ConfigError(`${file}: ${key} may not be in a settings file; keep it in ${source}`);
    }
    if (key === "telegram" && values.telegram !== null && typeof values.telegram === "object" && Object.hasOwn(values.telegram, "api-root")) {
      throw new ConfigError(
        `${file}: telegram.api-root may not be in a settings file (the bot's key is sent there); keep telegram: in ${source}`
      );
    }
    if (key === "settings") {
      throw new ConfigError(`${file}: a settings file may not point to another settings file`);
    }
    if (Object.hasOwn(own, key) && key !== "extensions") {
      throw new ConfigError(
        `${where}: ${key} is set both in ${source} and in ${file}; keep it in one place`
      );
    }
  }
  const fileExtensionsMap = values.extensions !== void 0 && values.extensions !== null ? expectMap2(values.extensions, `${file}: extensions`) : {};
  if (Object.hasOwn(fileExtensionsMap, "github")) {
    throw new ConfigError(
      `${file}: extensions.github may not be in a settings file (it holds the Apps' keys); keep it in ${source}`
    );
  }
  if (Object.hasOwn(own, "extensions") && Object.hasOwn(values, "extensions")) {
    const inConfig = expectMap2(own.extensions, `${where}.extensions`);
    const inFile = expectMap2(values.extensions, `${file}: extensions`);
    for (const name of Object.keys(inFile)) {
      if (Object.hasOwn(inConfig, name)) {
        throw new ConfigError(
          `${where}: extensions.${name} is set both in ${source} and in ${file}; keep it in one place`
        );
      }
    }
    const { extensions: _fileOnes, ...rest } = values;
    return {
      bot: { ...own, ...rest, extensions: { ...inConfig, ...inFile } },
      keys: new Set(Object.keys(rest)),
      fileExtensions: new Set(Object.keys(inFile)),
      dir: path3.dirname(file)
    };
  }
  return {
    bot: { ...own, ...values },
    keys: new Set(Object.keys(values)),
    dir: path3.dirname(file)
  };
}
function normaliseDir(dir, where) {
  const expanded = dir === "~" || dir.startsWith("~/") ? path3.join(homedir(), dir.slice(1)) : dir;
  if (!path3.isAbsolute(expanded)) {
    throw new ConfigError(`${where}: paths must be absolute or start with ~/`);
  }
  return path3.resolve(expanded);
}
function configuredRoles(bot) {
  const names = [];
  const seen = /* @__PURE__ */ new Set();
  const visit = /* @__PURE__ */ __name((value) => {
    if (value === null || typeof value !== "object" || seen.has(value)) {
      return;
    }
    seen.add(value);
    if (value instanceof Secret) {
      return;
    }
    if (value instanceof Map || Array.isArray(value)) {
      for (const entry of value.values()) {
        visit(entry);
      }
      return;
    }
    const record = value;
    if (typeof record.role === "string" && !names.includes(record.role)) {
      names.push(record.role);
    }
    for (const [key, entry] of Object.entries(record)) {
      if (key !== "roles") {
        visit(entry);
      }
    }
  }, "visit");
  visit(bot);
  return names;
}
function checkRouteRoles(bot, where) {
  const defined = bot.roles?.defined ?? DEFAULT_ROLES.defined;
  const missing = configuredRoles(bot).filter((role) => !defined.has(role));
  if (missing.length > 0) {
    throw new ConfigError(
      `${where}: routes name ${missing.length === 1 ? "role" : "roles"} ${missing.join(", ")}, which roles: does not define`
    );
  }
}
var import_yaml4, BOT_NAME2, ENVIRONMENT_SECTIONS, TOKEN, DEFAULT_API_ROOT, TENANT_KEY, DAY_MS3, DEFAULT_STALE_AFTER_MS, DEFAULT_RETENTION_MS, DURATION_UNITS, ConfigError, Secret, STRANGER_ROUTES, DEFAULT_STRANGERS, DEFAULT_STATUS_MESSAGE, DEFAULT_DELIVER_EDITS, DEFAULT_PEER_LIMITS, ALERT_KINDS, DEFAULT_ALERTS, DEFAULT_PERMISSION_RELAY_TIMEOUT_MS, PINS_FROM, DEFAULT_USAGE_RETENTION_MS, DEFAULT_KEEP_REACTION, CONFIRM_POLICIES, DEFAULT_TELEMETRY, LOG_LEVELS, DEFAULT_TRANSCRIBE_VENV, DEFAULT_TRANSCRIBE_MODEL, DEFAULT_TRANSCRIBE_MAX_DURATION_MS, DEFAULT_TRANSCRIBE_TIMEOUT_MS, JOB_NAME, COMMAND_NAME, RESERVED_COMMANDS, DEFAULT_START_DESCRIPTION, DELEGATE_MODES, OLD_DELEGATE_MODES, DEFAULT_TRIAGE_HISTORY, PHOTO_EXTENSIONS, MAX_PHOTO_BYTES, OS_NAME, MAX_SHARED_SOCKET, DEFAULT_FACTS, EXTENSION_SECTION_NAME, SHORT_UNITS, TAG_KEYS, TAG_FILE_KEYS, OLD_TAG_TARGETS, DMS_LEVEL_KEYS, BOOST_RULE_KEYS, BOOST_THANKS_KEYS, WELCOME_RULE_KEYS, WELCOME_ANSWER_KEYS, GUARD_RULE_KEYS, GUARD_ANSWER_KEYS, WATCH_KEYS, GITHUB_WATCH_KEYS, REPO_WATCH_KEYS, REPO_NAME, TOPIC_WATCH_KEYS, TOPIC_WATCH_FILE_KEYS, EVENT_ROUTE_KEYS, ROUTE_DEFINITION_KEYS, WEBHOOKS_KEYS, GITHUB_WEBHOOK_KEYS, DEFAULT_TELEGRAM_BUDGET, APPS_KEYS, TELEGRAM_LOGIN_KEYS, RELAY_KEYS, LINKS_KEYS, PERMANENT_APP_KEYS, PERMANENT_OWN_FIELDS, MANAGED_KEYS, BEHAVIOUR_KEYS, RENAMED_KEYS, RUNNER_PROGRESS, RELEASE_MODES, DEFAULT_RUNNER_STALL, ROLE_GITHUB_APP, TOOL_RULE, SECRET_BOT_KEYS;
var init_config = __esm({
  "src/shared/config.ts"() {
    "use strict";
    import_yaml4 = __toESM(require_dist(), 1);
    init_apps();
    init_boosts();
    init_code_commands();
    init_custody();
    init_envoy();
    init_exclude();
    init_grants();
    init_guard();
    init_inline();
    init_join_source();
    init_one_shot_links();
    init_reactions();
    init_roles();
    init_routes();
    init_sandboxes();
    init_schedule();
    init_secretary();
    init_session_filter();
    init_session_trust();
    init_share();
    init_tags();
    init_topic_watch();
    init_unknown_keys();
    init_watch();
    init_webhooks();
    init_welcome();
    init_widgets();
    BOT_NAME2 = /^[A-Za-z0-9_-]{1,64}$/;
    ENVIRONMENT_SECTIONS = [
      ["telegram", "production"],
      ["telegram-test", "test"]
    ];
    __name(canonicalBotName, "canonicalBotName");
    __name(botFileKey, "botFileKey");
    TOKEN = /^\d+:[A-Za-z0-9_-]{20,}$/;
    DEFAULT_API_ROOT = "https://api.telegram.org";
    TENANT_KEY = /^t_[A-Za-z0-9-]{1,64}_[A-Za-z0-9_-]{43,}$/;
    DAY_MS3 = 24 * 60 * 60 * 1e3;
    DEFAULT_STALE_AFTER_MS = 10 * 60 * 1e3;
    DEFAULT_RETENTION_MS = 7 * DAY_MS3;
    DURATION_UNITS = {
      h: 60 * 60 * 1e3,
      d: DAY_MS3,
      w: 7 * DAY_MS3,
      m: 30 * DAY_MS3,
      // months, approximated as 30 days
      y: 365 * DAY_MS3
    };
    __name(parseDuration, "parseDuration");
    ConfigError = class extends Error {
      static {
        __name(this, "ConfigError");
      }
      name = "ConfigError";
    };
    Secret = class {
      static {
        __name(this, "Secret");
      }
      #value;
      constructor(value) {
        this.#value = value;
      }
      /** The secret itself. Pass it straight to the API that needs it. */
      reveal() {
        return this.#value;
      }
      toString() {
        return "[redacted]";
      }
      toJSON() {
        return "[redacted]";
      }
      [inspect.custom]() {
        return "Secret([redacted])";
      }
    };
    __name(parseLazyBackfill, "parseLazyBackfill");
    __name(parseBotEnvoy, "parseBotEnvoy");
    STRANGER_ROUTES = ["refuse", "ignore"];
    DEFAULT_STRANGERS = {
      route: "refuse",
      ratePerHour: 3,
      askOwner: true,
      groups: /* @__PURE__ */ new Map()
    };
    DEFAULT_STATUS_MESSAGE = {
      enabled: true,
      pin: true,
      disconnectedAfterMs: 10 * 60 * 1e3
    };
    DEFAULT_DELIVER_EDITS = {
      debounceMs: 30 * 1e3,
      model: "haiku"
    };
    DEFAULT_PEER_LIMITS = { ratePerMinute: 10, maxChain: 6 };
    ALERT_KINDS = [
      "polling",
      "telegram-errors",
      "transcription",
      "store"
    ];
    DEFAULT_ALERTS = {
      kinds: { polling: true, "telegram-errors": true, transcription: true, store: true },
      cooldownMs: 30 * 60 * 1e3
    };
    DEFAULT_PERMISSION_RELAY_TIMEOUT_MS = 10 * 60 * 1e3;
    PINS_FROM = ["owner", "allowed", "anyone"];
    DEFAULT_USAGE_RETENTION_MS = 365 * DAY_MS3;
    __name(parsePinnedRetention, "parsePinnedRetention");
    __name(parsePinsFrom, "parsePinsFrom");
    DEFAULT_KEEP_REACTION = "\u270D";
    __name(parseKeepReaction, "parseKeepReaction");
    __name(parseWidgets, "parseWidgets");
    CONFIRM_POLICIES = ["destructive", "always", "never"];
    DEFAULT_TELEMETRY = {
      logLevel: "info",
      includeNames: false,
      includeUserIds: false,
      logMaxBytes: 5 * 1024 * 1024,
      logFiles: 3,
      metrics: true,
      metricsIntervalMs: 3e4,
      traces: false
    };
    __name(parseInterval, "parseInterval");
    LOG_LEVELS = ["debug", "info", "warn", "error"];
    __name(parseSize, "parseSize");
    __name(parseTelemetry, "parseTelemetry");
    __name(parseConfirm, "parseConfirm");
    __name(parseDmTopics, "parseDmTopics");
    DEFAULT_TRANSCRIBE_VENV = "~/.local/share/teleclaude/whisper";
    DEFAULT_TRANSCRIBE_MODEL = "large-v3-turbo";
    DEFAULT_TRANSCRIBE_MAX_DURATION_MS = 10 * 60 * 1e3;
    DEFAULT_TRANSCRIBE_TIMEOUT_MS = 5 * 60 * 1e3;
    __name(parseCommandWhere, "parseCommandWhere");
    JOB_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
    COMMAND_NAME = /^[a-z0-9_]{1,32}$/;
    RESERVED_COMMANDS = [
      "help",
      "status",
      "allow",
      "revoke",
      "users",
      "info",
      "usage",
      "inline",
      "frontdesk",
      "rename",
      "handoff",
      "role",
      "spawn",
      "sessions",
      "budget_alert",
      "settings",
      "reload_config",
      "restart_switchboard",
      "timers",
      "jobs",
      "secretary",
      "grants"
    ];
    __name(parseBotCustody, "parseBotCustody");
    __name(isReservedCommand, "isReservedCommand");
    DEFAULT_START_DESCRIPTION = "Start talking to the bot";
    DELEGATE_MODES = [
      "off",
      "triage",
      "delegate",
      "delegate+triage"
    ];
    OLD_DELEGATE_MODES = {
      agent: "delegate",
      "agent+triage": "delegate+triage"
    };
    DEFAULT_TRIAGE_HISTORY = { withinMs: 5 * 6e4, max: 10 };
    __name(defaultConfigPath, "defaultConfigPath");
    __name(managedBotsPath, "managedBotsPath");
    __name(readPrivate, "readPrivate");
    __name(loadConfig, "loadConfig");
    __name(mergeManaged, "mergeManaged");
    __name(parseConfig, "parseConfig");
    __name(parseConfigBody, "parseConfigBody");
    __name(checkCreatorDms, "checkCreatorDms");
    __name(parseCommands, "parseCommands");
    __name(parseCommandEntries, "parseCommandEntries");
    __name(checkHandlerFiles, "checkHandlerFiles");
    __name(checkHandlerArgs, "checkHandlerArgs");
    __name(checkCodeAccess, "checkCodeAccess");
    __name(checkPresses, "checkPresses");
    __name(parseCodeCommand, "parseCodeCommand");
    __name(checkCapabilities, "checkCapabilities");
    __name(parseJobs, "parseJobs");
    __name(checkHandlerEnv, "checkHandlerEnv");
    __name(checkDialogMode, "checkDialogMode");
    __name(checkCodeSpec, "checkCodeSpec");
    PHOTO_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
    MAX_PHOTO_BYTES = 10 * 1024 * 1024;
    __name(checkPhoto, "checkPhoto");
    __name(parseDelegate, "parseDelegate");
    __name(parseTriageHistory, "parseTriageHistory");
    __name(parseTriageHandoff, "parseTriageHandoff");
    __name(checkTriageHandoff, "checkTriageHandoff");
    __name(expectMap2, "expectMap");
    OS_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
    MAX_SHARED_SOCKET = 100;
    __name(parseSocketPath, "parseSocketPath");
    __name(parseShare, "parseShare");
    __name(parseRemote, "parseRemote");
    __name(parseSshRemote, "parseSshRemote");
    __name(remoteBot, "remoteBot");
    DEFAULT_FACTS = {
      everyMs: 5 * 60 * 1e3,
      dirSizeEveryMs: 30 * 60 * 1e3,
      dirSizeBudgetMs: 60 * 1e3,
      budgetEveryMs: 15 * 60 * 1e3
    };
    __name(parseFacts, "parseFacts");
    __name(parseSwitchboard, "parseSwitchboard");
    EXTENSION_SECTION_NAME = /^[a-z][a-z0-9-]{0,31}$/;
    __name(githubAccessOf, "githubAccessOf");
    __name(warnOlderUserAuth, "warnOlderUserAuth");
    __name(withGithubSection, "withGithubSection");
    __name(parseExtensionPaths, "parseExtensionPaths");
    __name(parseExtensionSections, "parseExtensionSections");
    __name(dropStorageBytes, "dropStorageBytes");
    __name(rejectUnknownKeys, "rejectUnknownKeys");
    SHORT_UNITS = { s: 1e3, m: 60 * 1e3, h: 60 * 60 * 1e3 };
    __name(parseShortDuration, "parseShortDuration");
    TAG_KEYS = [
      "route",
      "instructions",
      "model",
      "session",
      "role",
      "from",
      "chats",
      "retention",
      "priority"
    ];
    TAG_FILE_KEYS = ["instructions-file", "triage", "delegate", "stranger", "actions"];
    OLD_TAG_TARGETS = {
      session: "agent",
      agent: "delegate",
      triage: "triage"
    };
    __name(parseTags, "parseTags");
    __name(parseTagWatch, "parseTagWatch");
    __name(routeKeysOf, "routeKeysOf");
    __name(asConfigError, "asConfigError");
    __name(looseRouteSpecOf, "looseRouteSpecOf");
    __name(parseTagStranger, "parseTagStranger");
    __name(parseTagActions, "parseTagActions");
    __name(parseAlerts, "parseAlerts");
    __name(parseSecretary, "parseSecretary");
    __name(parsePeerLimits, "parsePeerLimits");
    DMS_LEVEL_KEYS = [...ROUTE_SPEC_KEYS, "response", "photo"];
    __name(parseDms, "parseDms");
    __name(parseDmsLevel, "parseDmsLevel");
    __name(parseStrangers, "parseStrangers");
    __name(parseStrangerRules, "parseStrangerRules");
    BOOST_RULE_KEYS = ["thanks", "notify-owner"];
    BOOST_THANKS_KEYS = ["text", "format", "visibility", "topic", ...ROUTE_SPEC_KEYS];
    __name(parseBoosts, "parseBoosts");
    __name(parseBoostRules, "parseBoostRules");
    __name(parseBoostThanks, "parseBoostThanks");
    WELCOME_RULE_KEYS = ["topic", "visibility", "retention", "max-per-minute"];
    WELCOME_ANSWER_KEYS = [
      "route",
      "text",
      "format",
      "photo",
      "photos",
      "mode",
      "visibility",
      "sources",
      ...ROUTE_SPEC_KEYS
    ];
    __name(parseWelcome, "parseWelcome");
    __name(parseWelcomeRules, "parseWelcomeRules");
    __name(parseWelcomeVisibility, "parseWelcomeVisibility");
    __name(parseWelcomeRetention, "parseWelcomeRetention");
    __name(parseWelcomePhotos, "parseWelcomePhotos");
    __name(parseWelcomeRoute, "parseWelcomeRoute");
    __name(readInstructionsFile, "readInstructionsFile");
    __name(parseWelcomeSources, "parseWelcomeSources");
    __name(parseWelcomeAnswer, "parseWelcomeAnswer");
    GUARD_RULE_KEYS = ["notify-owner", "notify-sound", "max-per-minute"];
    GUARD_ANSWER_KEYS = ["decision", "sources", ...ROUTE_SPEC_KEYS];
    __name(parseGuard, "parseGuard");
    __name(parseGuardRules, "parseGuardRules");
    __name(parseGuardDecision, "parseGuardDecision");
    __name(parseGuardAnswer, "parseGuardAnswer");
    WATCH_KEYS = ["github", "topics", "all"];
    GITHUB_WATCH_KEYS = ["interval", "budget", "repos"];
    REPO_WATCH_KEYS = [
      "source",
      "events",
      "chat",
      "topic",
      "text",
      "format",
      "approve-button",
      ...ROUTE_SPEC_KEYS
    ];
    REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
    __name(parseWatch, "parseWatch");
    __name(parseAllWatch, "parseAllWatch");
    __name(parseTopicWatches, "parseTopicWatches");
    TOPIC_WATCH_KEYS = ["route", "instructions", "model", "session", "role", "from", "events"];
    TOPIC_WATCH_FILE_KEYS = ["instructions-file", "triage", "delegate", "stranger"];
    __name(parseTopicWatch, "parseTopicWatch");
    __name(parseGithubWatch, "parseGithubWatch");
    __name(parseRepoWatch, "parseRepoWatch");
    EVENT_ROUTE_KEYS = REPO_WATCH_KEYS.filter((key) => key !== "source" && key !== "events");
    ROUTE_DEFINITION_KEYS = [
      "route",
      "delegate",
      "triage",
      "instructions",
      "instructions-file",
      "model"
    ];
    __name(eventRouteBase, "eventRouteBase");
    WEBHOOKS_KEYS = ["listen", "base-path", "public", "public-url", "github"];
    GITHUB_WEBHOOK_KEYS = ["secret", "secret-file"];
    __name(parsePublicUrl, "parsePublicUrl");
    __name(parseWebhooks, "parseWebhooks");
    DEFAULT_TELEGRAM_BUDGET = { perMinute: 20, burst: 5 };
    __name(parseTelegramBudget, "parseTelegramBudget");
    __name(parseTelegramSettings, "parseTelegramSettings");
    __name(parseApiRoot, "parseApiRoot");
    __name(isLoopbackHost, "isLoopbackHost");
    APPS_KEYS = [
      "public-url",
      "max-apps",
      "max-app-bytes",
      "unused-after",
      "direct-link",
      "permanent",
      "links",
      "relay",
      "telegram-login",
      "access-log"
    ];
    TELEGRAM_LOGIN_KEYS = ["client-secret-file"];
    RELAY_KEYS = [
      "max-message",
      "rate",
      "burst",
      "send-buffer",
      "connections-per-group",
      "sockets-per-person",
      "groups-per-socket",
      "ticket-ttl",
      "admit-timeout",
      "admissions-per-minute",
      "app-bytes-per-second",
      "bot-bytes-per-second"
    ];
    __name(parseRelayLimits, "parseRelayLimits");
    LINKS_KEYS = ["upload-max-size", "keep-uploads", "secret-folders"];
    __name(parseLinksConfig, "parseLinksConfig");
    PERMANENT_APP_KEYS = ["mount", "dir", "title", "access", "manifest", "files"];
    PERMANENT_OWN_FIELDS = ["id", "title", "access"];
    __name(parsePermanentManifest, "parsePermanentManifest");
    __name(parsePermanentFiles, "parsePermanentFiles");
    __name(parseApps2, "parseApps");
    __name(parseTelegramLogin, "parseTelegramLogin");
    __name(checkWebhookListeners, "checkWebhookListeners");
    __name(checkGithubBudget, "checkGithubBudget");
    __name(parseStatusMessage, "parseStatusMessage");
    __name(parseDeliverEdits, "parseDeliverEdits");
    __name(parseStaleAfter, "parseStaleAfter");
    MANAGED_KEYS = ["venv", "model", "device", "gpu-libraries", "language"];
    BEHAVIOUR_KEYS = ["auto", "video-notes", "max-duration", "timeout"];
    __name(parseTranscribe, "parseTranscribe");
    __name(optionalBoolean, "optionalBoolean");
    __name(expandHome, "expandHome");
    __name(expectBot, "expectBot");
    __name(resolvePath, "resolvePath");
    RENAMED_KEYS = {
      sidecar: "switchboard",
      wrapper: "runner"
    };
    __name(refuseRenamedKeys, "refuseRenamedKeys");
    RUNNER_PROGRESS = ["none", "line", "throttled", "summary", "each"];
    RELEASE_MODES = ["manual", "ask", "auto"];
    DEFAULT_RUNNER_STALL = {
      model: 2 * 6e4,
      tool: 10 * 6e4,
      quick: 2 * 6e4,
      background: 30 * 6e4
    };
    __name(parseRoles, "parseRoles");
    __name(parseInstructionsSource, "parseInstructionsSource");
    __name(parseInstructionsFrom, "parseInstructionsFrom");
    __name(parseRoleTools, "parseRoleTools");
    ROLE_GITHUB_APP = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
    TOOL_RULE = /^[A-Za-z0-9_.*-]+(\(.+\))?$/;
    __name(parseRolePick, "parseRolePick");
    __name(parseRunnerStall, "parseRunnerStall");
    __name(parseRunner, "parseRunner");
    SECRET_BOT_KEYS = ["api-key", "webhooks", "github"];
    __name(readSettingsFile, "readSettingsFile");
    __name(withSettings, "withSettings");
    __name(normaliseDir, "normaliseDir");
    __name(configuredRoles, "configuredRoles");
    __name(checkRouteRoles, "checkRouteRoles");
  }
});

// src/shared/telemetry/files.ts
import {
  appendFileSync,
  chmodSync,
  lstatSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync as statSync2
} from "node:fs";
import { homedir as homedir2 } from "node:os";
import path4 from "node:path";
function defaultTelemetryDir(env = process.env, platform = process.platform, home = homedir2()) {
  if (platform === "darwin") {
    return path4.join(home, "Library", "Logs", "teleclaude", "otel");
  }
  const base = env.XDG_STATE_HOME || path4.join(home, ".local", "state");
  return path4.join(base, "teleclaude", "otel");
}
function safePart(part) {
  return part.replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^\.+/, "_").slice(0, 64) || "_";
}
function processTracesFilePath(dir, kind, ...parts) {
  return path4.join(dir, `${[kind, ...parts.map(safePart)].join("-")}.traces.jsonl`);
}
function envoyTracesFilePath(dir) {
  return path4.join(dir, "envoy.traces.jsonl");
}
function tracingSection(sections) {
  return sections.find((section) => section?.traces === true);
}
function fileTracer(options) {
  const { telemetry } = options;
  if (telemetry?.traces !== true) {
    return new Tracer({ enabled: false });
  }
  const file = options.file(telemetry.dir ?? defaultTelemetryDir());
  let rotating;
  try {
    rotating = new RotatingFile({
      file,
      maxBytes: telemetry.logMaxBytes,
      keep: telemetry.logFiles,
      ...options.shared === true && { shared: true }
    });
  } catch (error) {
    options.warn(`no telemetry file ${file}: ${error.message}`);
    return new Tracer({ enabled: false });
  }
  return new Tracer({
    enabled: true,
    ...options.redact !== void 0 && { redact: options.redact },
    sink: /* @__PURE__ */ __name((span) => rotating.append(encodeSpanLine(span, options.resource, options.scope)), "sink")
  });
}
function ensurePrivateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 448 });
  const info = lstatSync(dir);
  if (!info.isDirectory()) {
    throw new Error(`${dir} is not a directory`);
  }
  if ((info.mode & 63) !== 0) {
    chmodSync(dir, 448);
  }
}
function resourceAttributes(base, env = process.env) {
  const extra = {};
  for (const pair of (env.OTEL_RESOURCE_ATTRIBUTES ?? "").split(",")) {
    const at = pair.indexOf("=");
    if (at > 0) {
      const key = pair.slice(0, at).trim();
      const raw = pair.slice(at + 1).trim();
      let value = raw;
      try {
        value = decodeURIComponent(raw);
      } catch {
      }
      if (key !== "") {
        extra[key] = value;
      }
    }
  }
  const service = env.OTEL_SERVICE_NAME?.trim();
  return {
    ...base,
    ...extra,
    ...service !== void 0 && service !== "" && { "service.name": service }
  };
}
var RotatingFile;
var init_files = __esm({
  "src/shared/telemetry/files.ts"() {
    "use strict";
    init_otlp();
    init_traces();
    __name(defaultTelemetryDir, "defaultTelemetryDir");
    __name(safePart, "safePart");
    __name(processTracesFilePath, "processTracesFilePath");
    __name(envoyTracesFilePath, "envoyTracesFilePath");
    __name(tracingSection, "tracingSection");
    __name(fileTracer, "fileTracer");
    __name(ensurePrivateDir, "ensurePrivateDir");
    RotatingFile = class {
      static {
        __name(this, "RotatingFile");
      }
      #options;
      #size;
      constructor(options) {
        this.#options = options;
        ensurePrivateDir(path4.dirname(options.file));
        try {
          this.#size = statSync2(options.file).size;
        } catch {
          this.#size = 0;
        }
      }
      append(line) {
        const bytes = Buffer.byteLength(line) + 1;
        if (this.#options.shared === true) {
          try {
            this.#size = statSync2(this.#options.file).size;
          } catch {
            this.#size = 0;
          }
        }
        if (this.#size > 0 && this.#size + bytes > this.#options.maxBytes) {
          this.#rotate();
        }
        appendFileSync(this.#options.file, `${line}
`, { mode: 384 });
        this.#size += bytes;
      }
      #rotate() {
        const { file, keep } = this.#options;
        if (keep <= 0) {
          rmSync(file, { force: true });
        } else {
          rmSync(`${file}.${keep}`, { force: true });
          for (let i = keep - 1; i >= 1; i--) {
            try {
              renameSync(`${file}.${i}`, `${file}.${i + 1}`);
            } catch {
            }
          }
          try {
            renameSync(file, `${file}.1`);
          } catch {
          }
        }
        this.#size = 0;
      }
    };
    __name(resourceAttributes, "resourceAttributes");
  }
});

// src/shared/telemetry/configured.ts
import { existsSync } from "node:fs";
async function configuredTracing(bot, warn, file = defaultConfigPath()) {
  let config;
  try {
    if (!existsSync(file)) {
      return void 0;
    }
    config = await loadConfig(file);
  } catch (error) {
    warn(`no traces: the config can't be read (${error.message})`);
    return void 0;
  }
  if (bot !== void 0) {
    const own = config.bots.get(bot);
    if (own !== void 0) {
      return tracingSection([own.telemetry]);
    }
    return tracingSection([config.telemetry]);
  }
  return tracingSection([
    config.telemetry,
    ...[...config.bots.values()].map((each) => each.telemetry)
  ]);
}
var init_configured = __esm({
  "src/shared/telemetry/configured.ts"() {
    "use strict";
    init_config();
    init_files();
    __name(configuredTracing, "configuredTracing");
  }
});

// src/shared/admin.ts
var init_admin = __esm({
  "src/shared/admin.ts"() {
    "use strict";
    init_config();
  }
});

// src/shared/buttons.ts
var init_buttons = __esm({
  "src/shared/buttons.ts"() {
    "use strict";
    init_format();
  }
});

// src/shared/chat-actions.ts
var CHAT_ACTION_DEFAULT_MS, CHAT_ACTION_MAX_MS;
var init_chat_actions = __esm({
  "src/shared/chat-actions.ts"() {
    "use strict";
    CHAT_ACTION_DEFAULT_MS = 60 * 1e3;
    CHAT_ACTION_MAX_MS = 5 * 60 * 1e3;
  }
});

// src/shared/extension-channel.ts
var MAX_CHANNEL_PAYLOAD;
var init_extension_channel = __esm({
  "src/shared/extension-channel.ts"() {
    "use strict";
    MAX_CHANNEL_PAYLOAD = 64 * 1024;
  }
});

// src/shared/usage.ts
var init_usage = __esm({
  "src/shared/usage.ts"() {
    "use strict";
  }
});

// src/shared/image-usage.ts
var init_image_usage = __esm({
  "src/shared/image-usage.ts"() {
    "use strict";
    init_usage();
  }
});

// src/shared/images.ts
var init_images = __esm({
  "src/shared/images.ts"() {
    "use strict";
  }
});

// src/shared/model-calls.ts
var init_model_calls = __esm({
  "src/shared/model-calls.ts"() {
    "use strict";
    init_custody();
    init_grants();
    init_images();
    init_traces();
  }
});

// src/shared/permission.ts
var init_permission = __esm({
  "src/shared/permission.ts"() {
    "use strict";
  }
});

// src/shared/polls.ts
var init_polls = __esm({
  "src/shared/polls.ts"() {
    "use strict";
  }
});

// src/shared/clock.ts
var init_clock = __esm({
  "src/shared/clock.ts"() {
    "use strict";
  }
});

// src/shared/budget.ts
var init_budget = __esm({
  "src/shared/budget.ts"() {
    "use strict";
    init_clock();
  }
});

// src/shared/session-facts.ts
var init_session_facts = __esm({
  "src/shared/session-facts.ts"() {
    "use strict";
    init_budget();
  }
});

// src/shared/settings.ts
var init_settings = __esm({
  "src/shared/settings.ts"() {
    "use strict";
  }
});

// src/shared/spawn.ts
var init_spawn = __esm({
  "src/shared/spawn.ts"() {
    "use strict";
    init_roles();
  }
});

// src/shared/spawn-query.ts
var init_spawn_query = __esm({
  "src/shared/spawn-query.ts"() {
    "use strict";
    init_custody();
    init_grants();
    init_spawn();
  }
});

// src/shared/stickers.ts
var init_stickers = __esm({
  "src/shared/stickers.ts"() {
    "use strict";
  }
});

// src/shared/store-jobs.ts
var init_store_jobs = __esm({
  "src/shared/store-jobs.ts"() {
    "use strict";
    init_config();
    init_schedule();
  }
});

// src/shared/timers.ts
var MAX_AHEAD_MS;
var init_timers = __esm({
  "src/shared/timers.ts"() {
    "use strict";
    init_roles();
    init_schedule();
    MAX_AHEAD_MS = 10 * 366 * 864e5;
  }
});

// src/shared/usage-trigger.ts
var init_usage_trigger = __esm({
  "src/shared/usage-trigger.ts"() {
    "use strict";
  }
});

// src/shared/user-requests.ts
var init_user_requests = __esm({
  "src/shared/user-requests.ts"() {
    "use strict";
  }
});

// src/shared/protocol.ts
function parseServerMessage(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("message must be an object");
  }
  const message = value;
  if (message.type === "response" && typeof message.id === "number") {
    if (typeof message.ok !== "boolean") {
      throw new ProtocolError("response must say whether it succeeded");
    }
    return value;
  }
  if (message.type === "event" && message.event !== null && typeof message.event === "object") {
    return value;
  }
  throw new ProtocolError("unknown message from switchboard");
}
var LIMITS, MAX_SESSION_DEADLINE_MS, DEFAULT_COLLECT_DEADLINE_MS, MAX_SESSION_SETTINGS_BYTES, MAX_EXTENSION_INPUT, TRANSFER_CHUNK_BYTES, ProtocolError, MAX_KEEP_MS, MAX_DRAFT_ID;
var init_protocol = __esm({
  "src/shared/protocol.ts"() {
    "use strict";
    init_admin();
    init_apps();
    init_buttons();
    init_chat_actions();
    init_code_commands();
    init_config();
    init_custody();
    init_envoy();
    init_extension_channel();
    init_format();
    init_guard();
    init_identity();
    init_image_usage();
    init_model_calls();
    init_one_shot_links();
    init_permission();
    init_polls();
    init_reactions();
    init_roles();
    init_secretary();
    init_session_facts();
    init_settings();
    init_spawn();
    init_spawn_query();
    init_stickers();
    init_store_jobs();
    init_tags();
    init_traces();
    init_timers();
    init_topic_watch();
    init_usage_trigger();
    init_user_requests();
    init_widgets();
    LIMITS = {
      sessionId: 256,
      label: 256,
      text: 64 * 1024,
      /** Telegram checks the real limit; this only keeps requests sane. */
      inlinePlaceholder: 256
    };
    MAX_SESSION_DEADLINE_MS = 24 * 60 * 60 * 1e3;
    DEFAULT_COLLECT_DEADLINE_MS = 5 * 60 * 1e3;
    MAX_SESSION_SETTINGS_BYTES = 64 * 1024;
    MAX_EXTENSION_INPUT = 256 * 1024;
    TRANSFER_CHUNK_BYTES = 512 * 1024;
    ProtocolError = class extends Error {
      static {
        __name(this, "ProtocolError");
      }
      name = "ProtocolError";
    };
    MAX_KEEP_MS = 10 * 366 * 24 * 60 * 60 * 1e3;
    __name(parseServerMessage, "parseServerMessage");
    MAX_DRAFT_ID = 2 ** 31 - 1;
  }
});

// src/shared/client.ts
import { connect } from "node:net";
var SwitchboardError, requestWrapper, SwitchboardConnection;
var init_client = __esm({
  "src/shared/client.ts"() {
    "use strict";
    init_ndjson();
    init_protocol();
    init_traces();
    SwitchboardError = class extends Error {
      constructor(code, message) {
        super(message);
        this.code = code;
      }
      code;
      static {
        __name(this, "SwitchboardError");
      }
      name = "SwitchboardError";
    };
    SwitchboardConnection = class _SwitchboardConnection {
      static {
        __name(this, "SwitchboardConnection");
      }
      /**
       * Every request of this process's connections goes through `wrapper` from now on (its
       * tracing: docs/observability.md#traces); undefined: sent as they are.
       */
      static wrapRequests(wrapper) {
        requestWrapper = wrapper;
      }
      #socket;
      #pending = /* @__PURE__ */ new Map();
      #eventListeners = [];
      #closeListeners = [];
      #decoder = new NdjsonDecoder();
      #onData = /* @__PURE__ */ __name((chunk) => {
        try {
          for (const value of this.#decoder.push(chunk)) {
            this.#dispatch(value);
          }
        } catch {
          this.#socket.destroy();
        }
      }, "#onData");
      #onError = /* @__PURE__ */ __name(() => {
      }, "#onError");
      #onSocketClose = /* @__PURE__ */ __name(() => this.#onClose(), "#onSocketClose");
      #nextId = 1;
      #closed = false;
      constructor(socket) {
        this.#socket = socket;
        socket.setEncoding("utf8");
        socket.on("data", this.#onData);
        socket.on("error", this.#onError);
        socket.on("close", this.#onSocketClose);
      }
      /** A connection over a stream that already reaches a switchboard (an SSH relay's stdio). */
      static fromStream(stream) {
        return new _SwitchboardConnection(stream);
      }
      /**
       * Hands the underlying stream over (to relay it, #225 step 13): this
       * connection stops reading it and is closed. Refused while a request is
       * waiting or a message is half read, which would be lost.
       */
      release() {
        if (this.#pending.size > 0 || this.#decoder.hasPartialLine) {
          throw new Error("the connection is in the middle of a message");
        }
        this.#socket.off("data", this.#onData);
        this.#socket.off("error", this.#onError);
        this.#socket.off("close", this.#onSocketClose);
        this.#closed = true;
        return this.#socket;
      }
      /** Connects to a switchboard socket; rejects if nothing is listening there. */
      static connect(socketPath) {
        return new Promise((resolve, reject) => {
          const socket = connect(socketPath);
          socket.once("connect", () => {
            socket.off("error", reject);
            resolve(new _SwitchboardConnection(socket));
          });
          socket.once("error", reject);
        });
      }
      /** Sends a request and resolves with the switchboard's reply, or rejects with a {@link SwitchboardError}. */
      request(body) {
        return requestWrapper === void 0 ? this.#send(body) : requestWrapper((each) => this.#send(each), body);
      }
      #send(body) {
        if (this.#closed) {
          return Promise.reject(new Error("connection to the switchboard is closed"));
        }
        const id = this.#nextId++;
        return new Promise((resolve, reject) => {
          this.#pending.set(id, { resolve, reject });
          this.#socket.write(encode({ ...body, id }));
        });
      }
      /**
       * Listens for events the switchboard pushes (to a registered bridge), each with the trace
       * context it came with, if any (docs/observability.md#traces).
       */
      onEvent(listener) {
        this.#eventListeners.push(listener);
      }
      /** Listens for the connection closing, from either side. */
      onClose(listener) {
        this.#closeListeners.push(listener);
      }
      get closed() {
        return this.#closed;
      }
      close() {
        this.#socket.end();
      }
      #dispatch(value) {
        const message = parseServerMessage(value);
        if (message.type === "event") {
          const fields = traceContextFields(message);
          const trace = fields.traceparent === void 0 ? void 0 : fields;
          for (const listener of this.#eventListeners) {
            listener(message.event, trace);
          }
          return;
        }
        const pending = this.#pending.get(message.id);
        if (pending === void 0) {
          return;
        }
        this.#pending.delete(message.id);
        if (message.ok) {
          pending.resolve({
            ...message.status !== void 0 && { status: message.status },
            ...message.sessions !== void 0 && { sessions: message.sessions },
            ...message.sessionSend !== void 0 && { sessionSend: message.sessionSend },
            ...message.queue !== void 0 && { queue: message.queue },
            ...message.handOff !== void 0 && { handOff: message.handOff },
            ...message.handoff !== void 0 && { handoff: message.handoff },
            ...message.handedOff !== void 0 && { handedOff: message.handedOff },
            ...message.refusal !== void 0 && { refusal: message.refusal },
            ...message.spawn !== void 0 && { spawn: message.spawn },
            ...message.runnerRestart !== void 0 && { runnerRestart: message.runnerRestart },
            ...message.health !== void 0 && { health: message.health },
            ...message.metrics !== void 0 && { metrics: message.metrics },
            ...message.tags !== void 0 && { tags: message.tags },
            ...message.topicWatches !== void 0 && { topicWatches: message.topicWatches },
            ...message.settings !== void 0 && { settings: message.settings },
            ...message.setting !== void 0 && { setting: message.setting },
            ...message.identity !== void 0 && { identity: message.identity },
            ...message.roles !== void 0 && { roles: message.roles },
            ...message.lead !== void 0 && { lead: message.lead },
            ...message.forgotten !== void 0 && { forgotten: message.forgotten },
            ...message.info !== void 0 && { info: message.info },
            ...message.sessionFacts !== void 0 && { sessionFacts: message.sessionFacts },
            ...message.history !== void 0 && { history: message.history },
            ...message.sessionHistory !== void 0 && { sessionHistory: message.sessionHistory },
            ...message.count !== void 0 && { count: message.count },
            ...message.kept !== void 0 && { kept: message.kept },
            ...message.pins !== void 0 && { pins: message.pins },
            ...message.download !== void 0 && { download: message.download },
            ...message.transcript !== void 0 && { transcript: message.transcript },
            ...message.sent !== void 0 && { sent: message.sent },
            ...message.poll !== void 0 && { poll: message.poll },
            ...message.polls !== void 0 && { polls: message.polls },
            ...message.contacts !== void 0 && { contacts: message.contacts },
            ...message.logs !== void 0 && { logs: message.logs },
            ...message.topics !== void 0 && { topics: message.topics },
            ...message.secretary !== void 0 && { secretary: message.secretary },
            ...message.presses !== void 0 && { presses: message.presses },
            ...message.usage !== void 0 && { usage: message.usage },
            ...message.extensions !== void 0 && { extensions: message.extensions },
            ...message.partCall !== void 0 && { partCall: message.partCall },
            ...message.reload !== void 0 && { reload: message.reload },
            ...message.extensionAnswer !== void 0 && {
              extensionAnswer: message.extensionAnswer
            },
            ...message.admin !== void 0 && { admin: message.admin },
            ...message.access !== void 0 && { access: message.access },
            ...message.bots !== void 0 && { bots: message.bots },
            ...message.inline !== void 0 && { inline: message.inline },
            ...message.botProfile !== void 0 && { botProfile: message.botProfile },
            ...message.allWatch !== void 0 && { allWatch: message.allWatch },
            ...message.claim !== void 0 && { claim: message.claim },
            ...message.runtimeSettings !== void 0 && {
              runtimeSettings: message.runtimeSettings
            },
            ...message.jobs !== void 0 && { jobs: message.jobs },
            ...message.botPlans !== void 0 && { botPlans: message.botPlans },
            ...message.widget !== void 0 && { widget: message.widget },
            ...message.own !== void 0 && { own: message.own },
            ...message.permission !== void 0 && { permission: message.permission },
            ...message.welcome !== void 0 && { welcome: message.welcome },
            ...message.guard !== void 0 && { guard: message.guard },
            ...message.apps !== void 0 && { apps: message.apps },
            ...message.stickers !== void 0 && { stickers: message.stickers },
            ...message.commandAnswer !== void 0 && { commandAnswer: message.commandAnswer },
            ...message.ownerRequest !== void 0 && { ownerRequest: message.ownerRequest },
            ...message.usersRequest !== void 0 && { usersRequest: message.usersRequest },
            ...message.timer !== void 0 && { timer: message.timer },
            ...message.oneShotLink !== void 0 && { oneShotLink: message.oneShotLink },
            ...message.sandboxRunner !== void 0 && { sandboxRunner: message.sandboxRunner },
            ...message.sandboxHealth !== void 0 && { sandboxHealth: message.sandboxHealth },
            ...message.runner !== void 0 && { runner: message.runner },
            ...message.attached !== void 0 && { attached: message.attached },
            ...message.challenge !== void 0 && { challenge: message.challenge },
            ...message.principal !== void 0 && { principal: message.principal },
            ...message.transfer !== void 0 && { transfer: message.transfer },
            ...message.chunk !== void 0 && { chunk: message.chunk },
            ...message.botSettings !== void 0 && { botSettings: message.botSettings }
          });
        } else {
          pending.reject(new SwitchboardError(message.error, message.message));
        }
      }
      #onClose() {
        if (this.#closed) {
          return;
        }
        this.#closed = true;
        for (const { reject } of this.#pending.values()) {
          reject(new Error("connection to the switchboard closed"));
        }
        this.#pending.clear();
        for (const listener of this.#closeListeners) {
          listener();
        }
      }
    };
  }
});

// src/shared/telemetry/http.ts
function portOf(url) {
  if (url.port !== "") {
    return Number(url.port);
  }
  return url.protocol === "https:" ? 443 : url.protocol === "http:" ? 80 : void 0;
}
function urlOf(input) {
  try {
    return new URL(input instanceof Request ? input.url : String(input));
  } catch {
    return void 0;
  }
}
function tracedFetch(tracer, fetcher) {
  return async (input, init) => {
    if (!tracer.enabled) {
      return fetcher(input, init);
    }
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const url = urlOf(input);
    const port = url === void 0 ? void 0 : portOf(url);
    const span = tracer.start(method, {
      kind: "client",
      attributes: {
        "http.request.method": method,
        "server.address": url?.hostname,
        "server.port": port,
        "url.scheme": url?.protocol.replace(/:$/, "")
      }
    });
    try {
      const response = await tracer.run(span, () => fetcher(input, init));
      span.setAttribute("http.response.status_code", response.status);
      if (response.status >= 400) {
        span.setAttribute("error.type", String(response.status));
        span.fail(`HTTP ${response.status}`);
      }
      return response;
    } catch (error) {
      const code = error.cause?.code;
      const type = typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code) ? code : error.name ?? "Error";
      span.setAttribute("error.type", type);
      span.fail(type);
      throw error;
    } finally {
      span.end();
    }
  };
}
var init_http = __esm({
  "src/shared/telemetry/http.ts"() {
    "use strict";
    __name(portOf, "portOf");
    __name(urlOf, "urlOf");
    __name(tracedFetch, "tracedFetch");
  }
});

// src/shared/telemetry/ipc.ts
function requestSpanName(type) {
  return `ipc ${type}`;
}
async function tracedRequest(tracer, send, body, attributes = {}) {
  if (!tracer.enabled || body.traceparent !== void 0) {
    return send(body);
  }
  const span = tracer.start(requestSpanName(body.type), {
    kind: "client",
    attributes: { "ipc.request.type": body.type, ...attributes }
  });
  try {
    const reply = await tracer.run(span, () => send({ ...body, ...traceContextOf(span) }));
    span.setAttribute("teleclaude.outcome", "ok");
    return reply;
  } catch (error) {
    const kind = error instanceof SwitchboardError ? error.code : "no-answer";
    span.setAttributes({ "teleclaude.outcome": kind, "error.type": kind });
    span.fail(kind);
    throw error;
  } finally {
    span.end();
  }
}
var init_ipc = __esm({
  "src/shared/telemetry/ipc.ts"() {
    "use strict";
    init_client();
    init_traces();
    __name(requestSpanName, "requestSpanName");
    __name(tracedRequest, "tracedRequest");
  }
});

// src/shared/telemetry/process.ts
import { hostname, userInfo } from "node:os";
function processTracer(options) {
  const host = options.host ?? hostname();
  const user = options.user ?? userInfo().username;
  const pid = options.pid ?? process.pid;
  return fileTracer({
    telemetry: options.telemetry,
    file: options.file,
    resource: resourceAttributes(
      {
        "service.name": `teleclaude-${options.service}`,
        "service.version": options.version,
        "service.instance.id": `${host}:${pid}`,
        "host.name": host,
        "process.owner": user,
        "process.pid": pid,
        ...options.attributes
      },
      options.env
    ),
    scope: { name: `teleclaude.${options.service}`, version: options.version },
    ...options.shared === true && { shared: true },
    warn: options.warn
  });
}
function traceContextFromEnv(env) {
  return parseTraceContext(env.TRACEPARENT, env.TRACESTATE);
}
function traceProcessRequests(tracer) {
  SwitchboardConnection.wrapRequests((send, body) => tracedRequest(tracer(), send, body));
  const fetcher = globalThis.fetch;
  if (typeof fetcher === "function") {
    globalThis.fetch = (input, init) => tracedFetch(tracer(), fetcher)(input, init);
  }
}
async function commandSpan(tracer, name, options, run2) {
  if (!tracer.enabled) {
    return run2();
  }
  const span = tracer.start(name, {
    kind: options.kind ?? "internal",
    parent: options.parent ?? null,
    ...options.attributes !== void 0 && { attributes: options.attributes }
  });
  try {
    const code = await tracer.run(span, run2);
    span.setAttribute("process.exit.code", code);
    if (code !== 0) {
      span.setAttribute("error.type", `exit ${code}`);
      span.fail(`exit ${code}`);
    }
    return code;
  } catch (error) {
    const kind = error.name ?? "Error";
    span.setAttribute("error.type", kind);
    span.fail(kind);
    throw error;
  } finally {
    span.end();
  }
}
var init_process = __esm({
  "src/shared/telemetry/process.ts"() {
    "use strict";
    init_client();
    init_files();
    init_http();
    init_ipc();
    init_traces();
    __name(processTracer, "processTracer");
    __name(traceContextFromEnv, "traceContextFromEnv");
    __name(traceProcessRequests, "traceProcessRequests");
    __name(commandSpan, "commandSpan");
  }
});

// src/shared/version.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import path5 from "node:path";
import { fileURLToPath } from "node:url";
function readBuild(fromFile = fileURLToPath(import.meta.url)) {
  const root = pluginRoot(fromFile);
  return root === void 0 ? { version: "unknown" } : buildIn(root, path5.join(root, ".claude-plugin", "plugin.json"));
}
function pluginRoot(fromFile = fileURLToPath(import.meta.url)) {
  let dir = path5.dirname(fromFile);
  for (let level = 0; level < 5; level++) {
    if (existsSync2(path5.join(dir, ".claude-plugin", "plugin.json"))) {
      return dir;
    }
    dir = path5.dirname(dir);
  }
  return void 0;
}
function buildIn(root, manifest) {
  let version = "unknown";
  try {
    const parsed = JSON.parse(readFileSync2(manifest, "utf8"));
    if (typeof parsed.version === "string") {
      version = parsed.version;
    }
  } catch {
  }
  try {
    const release = readFileSync2(path5.join(root, "RELEASE"), "utf8");
    const match = /built from ([0-9a-f]{7,})/.exec(release);
    if (match !== null) {
      return { version, source: match[1].slice(0, 12) };
    }
  } catch {
  }
  return { version };
}
var init_version = __esm({
  "src/shared/version.ts"() {
    "use strict";
    __name(readBuild, "readBuild");
    __name(pluginRoot, "pluginRoot");
    __name(buildIn, "buildIn");
  }
});

// src/shared/scope.ts
import { existsSync as existsSync3 } from "node:fs";
import path6 from "node:path";
function canUseScope(host = realHost()) {
  if (host.platform !== "linux" || !host.exists("/run/systemd/system")) {
    return false;
  }
  if (host.env.DBUS_SESSION_BUS_ADDRESS) {
    return true;
  }
  const runtime = host.env.XDG_RUNTIME_DIR;
  return runtime !== void 0 && runtime !== "" && host.exists(path6.join(runtime, "bus"));
}
function scopeCommand(unit, command2) {
  return [
    "systemd-run",
    "--user",
    "--scope",
    `--unit=${unit}`,
    "--collect",
    "--quiet",
    "--",
    ...command2
  ];
}
function classifyScopeFailure(output) {
  if (/Unit \S+\.scope (already exists|was already loaded)/.test(output)) {
    return "exists";
  }
  if (/^(Failed to (start transient scope unit|connect to (user scope )?bus|create bus connection|find executable)|systemd-run: )/m.test(
    output
  )) {
    return "systemd-run";
  }
  return void 0;
}
var realHost;
var init_scope = __esm({
  "src/shared/scope.ts"() {
    "use strict";
    realHost = /* @__PURE__ */ __name(() => ({
      platform: process.platform,
      env: process.env,
      exists: existsSync3
    }), "realHost");
    __name(canUseScope, "canUseScope");
    __name(scopeCommand, "scopeCommand");
    __name(classifyScopeFailure, "classifyScopeFailure");
  }
});

// src/shared/launcher.ts
import { spawn as nodeSpawn } from "node:child_process";
import { appendFile, open, stat as stat2 } from "node:fs/promises";
async function connectOrStart(options) {
  try {
    return await options.connect();
  } catch {
  }
  if (options.command[0] === void 0) {
    throw new Error("no switchboard command given");
  }
  const spawn2 = options.spawn ?? nodeSpawn;
  const what = options.what ?? "the switchboard";
  const start = /* @__PURE__ */ __name(async (argv) => {
    const [executable, ...args] = argv;
    const state = {};
    const log = await open(options.logPath, "a", 384);
    try {
      const child = spawn2(executable, args, {
        detached: true,
        stdio: ["ignore", log.fd, log.fd],
        env: options.env ?? process.env
      });
      child.on("exit", (code, signal) => {
        state.exited ??= { code, signal };
      });
      child.on("error", (error) => {
        state.exited ??= { code: null, signal: null, spawnError: error.message };
      });
      child.unref();
    } finally {
      await log.close();
    }
    return state;
  }, "start");
  const note2 = /* @__PURE__ */ __name((text3) => appendFile(options.logPath, `[teleclaude launcher] ${(/* @__PURE__ */ new Date()).toISOString()} ${text3}
`, {
    mode: 384
  }).catch(() => void 0), "note");
  if (options.startNote !== void 0) {
    await note2(options.startNote);
  }
  let scoped = options.scopeUnit !== void 0;
  let logStart = 0;
  const startOwn = /* @__PURE__ */ __name(async () => {
    logStart = scoped ? await logSize(options.logPath) : 0;
    return start(
      scoped ? scopeCommand(options.scopeUnit, options.command) : options.command
    );
  }, "startOwn");
  let viaService = options.serviceStart !== void 0 && options.serviceStart.length > 0;
  let current = viaService ? await start(options.serviceStart) : await startOwn();
  const fallBack = /* @__PURE__ */ __name(async (why) => {
    scoped = false;
    await note2(`could not start ${what} in ${options.scopeUnit} (${why}); starting it directly`);
    current = await start(options.command);
  }, "fallBack");
  const deadline = Date.now() + (options.timeoutMs ?? 1e4);
  let wait = 25;
  let existing = false;
  for (; ; ) {
    try {
      return await options.connect();
    } catch {
    }
    const exited = current.exited;
    if (viaService && exited !== void 0 && exited.code !== 0) {
      viaService = false;
      await note2(
        `could not start ${what} through its service (${exited.spawnError ?? `${options.serviceStart[0]} exited with code ${exited.code}`}); starting it directly`
      );
      current = await startOwn();
      continue;
    }
    if (exited !== void 0 && exited.code !== 0 && !existing) {
      if (scoped && exited.spawnError !== void 0) {
        await fallBack(exited.spawnError);
        continue;
      }
      if (scoped && exited.code !== null) {
        const failure2 = classifyScopeFailure(await readFrom(options.logPath, logStart));
        if (failure2 === "exists") {
          existing = true;
        } else if (failure2 === "systemd-run") {
          await fallBack(`systemd-run exited with code ${exited.code}`);
          continue;
        }
      }
      if (!existing) {
        throw new Error(
          `${what} exited (${exited.signal ?? exited.spawnError ?? `code ${exited.code}`}); see ${options.logPath}`
        );
      }
    }
    if (Date.now() > deadline) {
      throw new Error(
        existing ? `${what} in ${options.scopeUnit} did not answer in time; see ${options.logPath}` : `${what} did not start in time; see ${options.logPath}`
      );
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
    wait = Math.min(wait * 2, 250);
  }
}
async function logSize(file) {
  try {
    return (await stat2(file)).size;
  } catch {
    return 0;
  }
}
async function readFrom(file, offset) {
  try {
    const handle = await open(file, "r");
    try {
      const buffer = Buffer.alloc(64 * 1024);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      return buffer.subarray(0, bytesRead).toString("utf8");
    } finally {
      await handle.close();
    }
  } catch {
    return "";
  }
}
var init_launcher = __esm({
  "src/shared/launcher.ts"() {
    "use strict";
    init_scope();
    __name(connectOrStart, "connectOrStart");
    __name(logSize, "logSize");
    __name(readFrom, "readFrom");
  }
});

// src/shared/switchboard-env.ts
function switchboardEnv(env = process.env) {
  const out2 = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === void 0 || EXCLUDED.has(name)) {
      continue;
    }
    if (NAMES.has(name) || PREFIXES.some((prefix) => name.startsWith(prefix))) {
      out2[name] = value;
    }
  }
  return out2;
}
var NAMES, PREFIXES, EXCLUDED;
var init_switchboard_env = __esm({
  "src/shared/switchboard-env.ts"() {
    "use strict";
    NAMES = /* @__PURE__ */ new Set([
      "PATH",
      "HOME",
      "USER",
      "LOGNAME",
      "LANG",
      "LANGUAGE",
      "TZ",
      "TMPDIR",
      // systemd-run reaches the user manager through it.
      "DBUS_SESSION_BUS_ADDRESS",
      "OTEL_SERVICE_NAME",
      "OTEL_RESOURCE_ATTRIBUTES",
      // The network as the user set it up: Telegram, and pip for transcription.
      "HTTP_PROXY",
      "HTTPS_PROXY",
      "NO_PROXY",
      "ALL_PROXY",
      "http_proxy",
      "https_proxy",
      "no_proxy",
      "all_proxy",
      "SSL_CERT_FILE",
      "SSL_CERT_DIR",
      "NODE_EXTRA_CA_CERTS",
      "REQUESTS_CA_BUNDLE",
      // The transcriber's GPU choice.
      "CUDA_VISIBLE_DEVICES"
    ]);
    PREFIXES = ["XDG_", "LC_", "TELECLAUDE_", "PIP_", "HF_"];
    EXCLUDED = /* @__PURE__ */ new Set([
      // Set by the switchboard for its own re-launch.
      "TELECLAUDE_DETACHED",
      // A personal access token; models are public.
      "HF_TOKEN"
    ]);
    __name(switchboardEnv, "switchboardEnv");
  }
});

// src/switchboard/lock.ts
import { open as open2, readFile as readFile2, stat as stat3, unlink } from "node:fs/promises";
import { connect as connect3 } from "node:net";
async function acquireLock(lockPath, options = {}) {
  const pid = options.pid ?? process.pid;
  const isAlive = options.isAlive ?? processExists;
  const isServing = options.isServing ?? (async () => false);
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  const holderIsLive = /* @__PURE__ */ __name(async () => {
    const info = await stat3(lockPath).catch(() => void 0);
    if (info === void 0) {
      return false;
    }
    const young = Date.now() - info.mtimeMs < graceMs;
    const holder = await readPid(lockPath);
    if (holder === void 0) {
      return young;
    }
    if (!isAlive(holder)) {
      return false;
    }
    return young || await isServing();
  }, "holderIsLive");
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (await tryCreate(lockPath, pid)) {
      return new Lock(lockPath, pid);
    }
    if (await holderIsLive()) {
      return void 0;
    }
    await breakStaleLock(lockPath, pid, holderIsLive);
  }
  throw new Error(`could not acquire ${lockPath}`);
}
function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
function socketIsServing(socketPath, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = connect3(socketPath);
    const done = /* @__PURE__ */ __name((serving) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(serving);
    }, "done");
    const timer = setTimeout(() => done(false), timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}
async function tryCreate(lockPath, pid) {
  let handle;
  try {
    handle = await open2(lockPath, "wx", 384);
  } catch (error) {
    if (error.code === "EEXIST") {
      return false;
    }
    throw error;
  }
  try {
    await handle.writeFile(`${pid}
`);
  } finally {
    await handle.close();
  }
  return true;
}
async function breakStaleLock(lockPath, pid, holderIsLive) {
  const breakPath = `${lockPath}.break`;
  if (!await tryCreate(breakPath, pid)) {
    const info = await stat3(breakPath).catch(() => void 0);
    if (info !== void 0 && Date.now() - info.mtimeMs > BREAK_STALE_MS) {
      await unlink(breakPath).catch(() => {
      });
    }
    await delay(10 + Math.random() * 40);
    return;
  }
  try {
    if (!await holderIsLive()) {
      await unlink(lockPath).catch(() => {
      });
    }
  } finally {
    await unlink(breakPath).catch(() => {
    });
  }
}
async function readPid(file) {
  const text3 = await readFile2(file, "utf8").catch(() => "");
  const pid = Number.parseInt(text3.trim(), 10);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : void 0;
}
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
var DEFAULT_GRACE_MS, BREAK_STALE_MS, MAX_ATTEMPTS, Lock;
var init_lock = __esm({
  "src/switchboard/lock.ts"() {
    "use strict";
    DEFAULT_GRACE_MS = 1e4;
    BREAK_STALE_MS = 1e4;
    MAX_ATTEMPTS = 20;
    Lock = class {
      static {
        __name(this, "Lock");
      }
      #path;
      #pid;
      constructor(path10, pid) {
        this.#path = path10;
        this.#pid = pid;
      }
      /** Removes the lock file if it still records this lock's PID. */
      async release() {
        if (await readPid(this.#path) === this.#pid) {
          await unlink(this.#path).catch(() => {
          });
        }
      }
    };
    __name(acquireLock, "acquireLock");
    __name(processExists, "processExists");
    __name(socketIsServing, "socketIsServing");
    __name(tryCreate, "tryCreate");
    __name(breakStaleLock, "breakStaleLock");
    __name(readPid, "readPid");
    __name(delay, "delay");
  }
});

// src/envoy/library.ts
import { spawn } from "node:child_process";
import { existsSync as existsSync4 } from "node:fs";
import { mkdir as mkdir2, readFile as readFile3, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir as homedir3 } from "node:os";
import path7 from "node:path";
import { pathToFileURL } from "node:url";
function libraryDir(env = process.env, home = homedir3()) {
  const base = env.XDG_DATA_HOME || path7.join(home, ".local", "share");
  return path7.join(base, "teleclaude", "envoy-library");
}
async function loadLibrary(dir = libraryDir(), beside = import.meta.url) {
  const errors = [];
  for (const base of [path7.join(dir, "package.json"), beside]) {
    if (base !== beside && !existsSync4(base)) {
      continue;
    }
    try {
      const require2 = createRequire(base);
      const Database = require2("better-sqlite3");
      new Database(":memory:").close();
      return await importPackage(base, "@mtcute/node");
    } catch (error) {
      errors.push(error.message.split("\n")[0] ?? "");
    }
  }
  throw new LibraryLoadError(errors.join("; "));
}
async function importPackage(base, name) {
  const require2 = createRequire(base);
  const resolved = require2.resolve(name);
  for (let dir = path7.dirname(resolved); ; dir = path7.dirname(dir)) {
    const file = path7.join(dir, "package.json");
    if (existsSync4(file)) {
      const manifest = JSON.parse(await readFile3(file, "utf8"));
      if (manifest.name === name) {
        const entry = manifest.exports?.["."]?.import;
        const module = typeof entry === "string" ? entry : entry?.default;
        return module === void 0 ? require2(name) : import(pathToFileURL(path7.join(dir, module)).href);
      }
    }
    if (path7.dirname(dir) === dir) {
      return require2(name);
    }
  }
}
function npmPath() {
  const beside = path7.join(path7.dirname(process.execPath), "npm");
  return existsSync4(beside) ? beside : "npm";
}
async function readMarker(dir) {
  try {
    const marker = JSON.parse(await readFile3(path7.join(dir, MARKER), "utf8"));
    if (typeof marker === "object" && marker !== null && typeof marker.node === "string") {
      return marker;
    }
  } catch {
  }
  return void 0;
}
async function installLibrary(options = { out: /* @__PURE__ */ __name(() => {
}, "out") }) {
  const dir = options.dir ?? libraryDir();
  const node = options.node ?? process.versions.modules;
  await mkdir2(dir, { recursive: true, mode: 448 });
  const lockFile = path7.join(dir, ".install.lock");
  const lockOptions = { isServing: /* @__PURE__ */ __name(async () => true, "isServing"), ...options.lock };
  let lock = await acquireLock(lockFile, lockOptions);
  if (lock === void 0) {
    options.out(`another install into ${dir} is under way: waiting for it`);
    const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    while (lock === void 0) {
      await sleep(LOCK_POLL_MS);
      lock = await acquireLock(lockFile, lockOptions);
    }
  }
  try {
    const manifest = {
      name: "teleclaude-envoy-library",
      private: true,
      description: "The library of teleclaude's envoy; installed by teleclaude envoy install.",
      dependencies: LIBRARY_PACKAGES
    };
    const file = path7.join(dir, "package.json");
    const before = existsSync4(file) ? await readFile3(file, "utf8") : void 0;
    const text3 = `${JSON.stringify(manifest, null, 2)}
`;
    if (before !== text3) {
      await writeFile(file, text3, { mode: 384 });
    }
    const modules = path7.join(dir, "node_modules");
    if (existsSync4(modules) && (await readMarker(dir))?.node !== node) {
      options.out(`${modules} may be built for another Node: installing it afresh`);
      await rm(path7.join(dir, MARKER), { force: true });
      await rm(modules, { recursive: true, force: true });
    }
    options.out(
      `installing ${Object.entries(LIBRARY_PACKAGES).map(([name, version]) => `${name}@${version}`).join(", ")} into ${dir}`
    );
    const npm = options.npm ?? npmPath();
    const code = await (options.run ?? runProgram)(
      npm,
      ["install", "--omit=dev", "--no-audit", "--no-fund"],
      dir
    );
    if (code !== 0) {
      throw new Error(`npm install in ${dir} failed (exit ${code})`);
    }
    await (options.load ?? ((at) => loadLibrary(at, path7.join(at, "package.json"))))(dir);
    const marker = { node, packages: { ...LIBRARY_PACKAGES } };
    await writeFile(path7.join(dir, MARKER), `${JSON.stringify(marker, null, 2)}
`, {
      mode: 384
    });
    options.out("the envoy's library is installed and loads");
  } finally {
    await lock.release();
  }
}
async function installedVersion(dir, name) {
  try {
    const manifest = JSON.parse(
      await readFile3(path7.join(dir, "node_modules", name, "package.json"), "utf8")
    );
    return typeof manifest.version === "string" ? manifest.version : void 0;
  } catch {
    return void 0;
  }
}
function probeNative(dir, run2) {
  return run2(
    process.execPath,
    [
      "-e",
      'const D = require("node:module").createRequire(process.argv[1])("better-sqlite3"); new D(":memory:").close();',
      path7.join(dir, "package.json")
    ],
    dir
  );
}
async function libraryMismatch(dir = libraryDir(), options = {}) {
  if (!existsSync4(path7.join(dir, "package.json"))) {
    return void 0;
  }
  for (const [name, pinned] of Object.entries(LIBRARY_PACKAGES)) {
    const version = await installedVersion(dir, name);
    if (version !== pinned) {
      return version === void 0 ? `${name} isn't installed in ${dir}` : `${dir} holds ${name} ${version}, not ${pinned}`;
    }
  }
  const node = options.node ?? process.versions.modules;
  const marker = await readMarker(dir);
  if (marker !== void 0 && marker.node !== node) {
    return `${dir} was installed for another Node (ABI ${marker.node}, this one's ${node})`;
  }
  if (await probeNative(dir, options.run ?? runProgram) !== 0) {
    return `better-sqlite3's native part in ${dir} doesn't load under this Node`;
  }
  return void 0;
}
function diskLibraryLoaderDeps(log, dir = libraryDir()) {
  return {
    load: /* @__PURE__ */ __name(() => loadLibrary(dir), "load"),
    mismatch: /* @__PURE__ */ __name(() => libraryMismatch(dir), "mismatch"),
    install: /* @__PURE__ */ __name(() => installLibrary({
      dir,
      out: log,
      // Checked in a Node of its own: the envoy loads it once, after the install.
      load: /* @__PURE__ */ __name(async (at) => {
        if (await probeNative(at, runProgram) !== 0) {
          throw new Error("better-sqlite3's native part doesn't load under this Node");
        }
      }, "load")
    }), "install"),
    log
  };
}
function libraryLoader(deps) {
  let attempted = false;
  let installError;
  const attempt = /* @__PURE__ */ __name(async (reason) => {
    attempted = true;
    deps.log(`installing the envoy's library by itself: ${reason}`);
    try {
      await deps.install();
      deps.log("installed the envoy's library");
    } catch (error) {
      installError = error.message;
      deps.log(`installing the envoy's library failed: ${installError}`);
    }
  }, "attempt");
  const failure2 = /* @__PURE__ */ __name((error) => error instanceof LibraryLoadError && installError !== void 0 ? new LibraryLoadError(error.detail, installError) : error, "failure");
  return async () => {
    if (!attempted) {
      const mismatch = await deps.mismatch().catch((error) => {
        deps.log(`checking the envoy's library failed: ${error.message}`);
        return void 0;
      });
      if (mismatch !== void 0) {
        await attempt(mismatch);
      }
    }
    try {
      return await deps.load();
    } catch (error) {
      if (attempted) {
        throw failure2(error);
      }
      await attempt(error instanceof LibraryLoadError ? error.detail : error.message);
    }
    try {
      return await deps.load();
    } catch (error) {
      throw failure2(error);
    }
  };
}
var LIBRARY_PACKAGES, LibraryLoadError, runProgram, MARKER, LOCK_POLL_MS;
var init_library = __esm({
  "src/envoy/library.ts"() {
    "use strict";
    init_lock();
    LIBRARY_PACKAGES = {
      "@mtcute/node": "0.32.9",
      "better-sqlite3": "12.11.1"
    };
    __name(libraryDir, "libraryDir");
    LibraryLoadError = class extends Error {
      static {
        __name(this, "LibraryLoadError");
      }
      detail;
      constructor(detail, installError) {
        super(
          `the envoy's library (mtcute) can't be loaded${detail === "" ? "" : ` (${detail})`}${installError === void 0 ? "" : `, and installing it failed (${installError})`}: run teleclaude envoy install`
        );
        this.detail = detail;
      }
    };
    __name(loadLibrary, "loadLibrary");
    __name(importPackage, "importPackage");
    runProgram = /* @__PURE__ */ __name((file, args, cwd) => new Promise((resolve, reject) => {
      const child = spawn(file, args, { cwd, stdio: ["ignore", "inherit", "inherit"] });
      child.once("error", reject);
      child.once("exit", (code) => resolve(code ?? 1));
    }), "runProgram");
    __name(npmPath, "npmPath");
    MARKER = ".teleclaude-install.json";
    __name(readMarker, "readMarker");
    LOCK_POLL_MS = 500;
    __name(installLibrary, "installLibrary");
    __name(installedVersion, "installedVersion");
    __name(probeNative, "probeNative");
    __name(libraryMismatch, "libraryMismatch");
    __name(diskLibraryLoaderDeps, "diskLibraryLoaderDeps");
    __name(libraryLoader, "libraryLoader");
  }
});

// src/shared/config-edit.ts
import { randomBytes as randomBytes3 } from "node:crypto";
import { chmod as chmod2, open as open3, readFile as readFile4, rename, rm as rm2, stat as stat4 } from "node:fs/promises";
import path8 from "node:path";
async function replaceFile(file, text3, mode) {
  const temp = path8.join(
    path8.dirname(file),
    `.${path8.basename(file)}.${randomBytes3(6).toString("hex")}.tmp`
  );
  const handle = await open3(temp, "wx", 384);
  try {
    await handle.writeFile(text3, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await chmod2(temp, mode & 511);
    await rename(temp, file);
  } catch (error) {
    await rm2(temp, { force: true });
    throw error;
  }
}
var import_yaml5;
var init_config_edit = __esm({
  "src/shared/config-edit.ts"() {
    "use strict";
    import_yaml5 = __toESM(require_dist(), 1);
    init_yaml_preserve();
    __name(replaceFile, "replaceFile");
  }
});

// src/shared/upgrade.ts
var init_upgrade = __esm({
  "src/shared/upgrade.ts"() {
    "use strict";
    init_version();
  }
});

// src/shared/installed-builds.ts
var init_installed_builds = __esm({
  "src/shared/installed-builds.ts"() {
    "use strict";
    init_upgrade();
    init_version();
  }
});

// src/shared/restart.ts
var init_restart = __esm({
  "src/shared/restart.ts"() {
    "use strict";
    init_client();
  }
});

// src/shared/legacy-names.ts
var init_legacy_names = __esm({
  "src/shared/legacy-names.ts"() {
    "use strict";
    init_restart();
    init_scope();
  }
});

// src/shared/project.ts
var import_yaml6, MAX_PROJECT_FILE_BYTES;
var init_project = __esm({
  "src/shared/project.ts"() {
    "use strict";
    import_yaml6 = __toESM(require_dist(), 1);
    init_config();
    init_unknown_keys();
    MAX_PROJECT_FILE_BYTES = 64 * 1024;
  }
});

// src/shared/ssh-relay.ts
var init_ssh_relay = __esm({
  "src/shared/ssh-relay.ts"() {
    "use strict";
    init_client();
    init_share();
  }
});

// src/shared/switchboard-service.ts
var init_switchboard_service = __esm({
  "src/shared/switchboard-service.ts"() {
    "use strict";
  }
});

// src/shared/switchboard.ts
function targetPaths(bot) {
  const paths = botPaths(bot.fileKey);
  return bot.remote?.socket === void 0 ? paths : { ...paths, socket: bot.remote.socket };
}
var MAX_INSTRUCTIONS_BYTES;
var init_switchboard = __esm({
  "src/shared/switchboard.ts"() {
    "use strict";
    init_client();
    init_config();
    init_installed_builds();
    init_launcher();
    init_legacy_names();
    init_paths();
    init_project();
    init_scope();
    init_share();
    init_ssh_relay();
    init_switchboard_env();
    init_switchboard_service();
    init_version();
    init_widgets();
    __name(targetPaths, "targetPaths");
    MAX_INSTRUCTIONS_BYTES = 64 * 1024;
  }
});

// src/envoy/audit.ts
function auditLine(entry) {
  return `${JSON.stringify(entry)}
`;
}
var init_audit = __esm({
  "src/envoy/audit.ts"() {
    "use strict";
    __name(auditLine, "auditLine");
  }
});

// src/envoy/telegram.ts
function telegramCode(error) {
  return error instanceof TelegramCallError ? error.code : void 0;
}
var TelegramCallError, UnknownPeerError;
var init_telegram = __esm({
  "src/envoy/telegram.ts"() {
    "use strict";
    TelegramCallError = class extends Error {
      constructor(code) {
        super(`Telegram answered ${code}`);
        this.code = code;
      }
      code;
      static {
        __name(this, "TelegramCallError");
      }
      name = "TelegramCallError";
    };
    UnknownPeerError = class extends Error {
      constructor(chatId2) {
        super(
          `the account's session doesn't know chat ${chatId2} yet (no access hash stored), and the envoy looks nobody up: open the chat in the account's Telegram app, or have the person write, then try again`
        );
        this.chatId = chatId2;
      }
      chatId;
      static {
        __name(this, "UnknownPeerError");
      }
      name = "UnknownPeerError";
    };
    __name(telegramCode, "telegramCode");
  }
});

// src/envoy/backfill.ts
function floodSeconds(code) {
  const match = code === void 0 ? null : /^(?:FLOOD_WAIT|FLOOD_PREMIUM_WAIT)_(\d+)$/.exec(code);
  return match === null ? void 0 : Number(match[1]);
}
function pieces(messages) {
  const out2 = [];
  let piece = [];
  let size = 0;
  for (const message of messages) {
    const length = JSON.stringify(message).length;
    if (piece.length > 0 && size + length > STEP_BUDGET) {
      out2.push(piece);
      piece = [];
      size = 0;
    }
    piece.push(message);
    size += length;
  }
  if (piece.length > 0) {
    out2.push(piece);
  }
  return out2;
}
async function runBackfill(deps, chats, since) {
  const outcome = { cached: 0, fetched: 0, failedChats: 0 };
  const check = /* @__PURE__ */ __name(() => {
    if (deps.signal.aborted) {
      throw new Cancelled("the backfill was cancelled");
    }
  }, "check");
  const tell = /* @__PURE__ */ __name(async (step) => {
    try {
      await deps.tell(step);
    } catch (error) {
      throw new Untold(`the bot didn't take a step (${error.message})`);
    }
  }, "tell");
  const tellMessages = /* @__PURE__ */ __name(async (chatId2, messages, cached) => {
    const shown = since === void 0 ? messages : messages.filter((m) => m.at >= since);
    for (const piece of pieces(shown)) {
      check();
      await tell({ kind: "messages", chatId: chatId2, messages: piece, cached });
    }
  }, "tellMessages");
  const page = /* @__PURE__ */ __name(async (chatId2, query) => {
    for (; ; ) {
      check();
      try {
        const got = await deps.client.history(chatId2, { ...query, limit: HISTORY_PAGE });
        const ids = got.messages.map((message) => message.messageId);
        await deps.audit({
          chatId: chatId2,
          count: got.messages.length,
          ...ids.length > 0 && { range: [Math.min(...ids), Math.max(...ids)] },
          outcome: "done"
        });
        deps.cache.put(got.messages, deps.now());
        return got;
      } catch (error) {
        const code = telegramCode(error);
        const seconds = floodSeconds(code);
        if (seconds === void 0) {
          if (code !== void 0) {
            await deps.audit({ chatId: chatId2, count: 0, outcome: code });
          }
          throw error;
        }
        await deps.audit({ chatId: chatId2, count: 0, outcome: "flood-waited" });
        deps.floodWait?.(seconds);
        await tell({ kind: "flood-wait", seconds });
        await deps.sleep(seconds * 1e3, deps.signal).catch(() => check());
      }
    }
  }, "page");
  const chat = /* @__PURE__ */ __name(async (chatId2) => {
    let cached = 0;
    let fetched = 0;
    let span = deps.cache.span(chatId2);
    if (span !== void 0) {
      let after = span.oldestId - 1;
      for (; ; ) {
        const messages = deps.cache.after(chatId2, after, HISTORY_PAGE, {
          throughId: span.newestId,
          since
        });
        if (messages.length === 0) {
          break;
        }
        await tellMessages(chatId2, messages, true);
        cached += messages.length;
        after = messages.at(-1)?.messageId ?? after;
      }
      let newest = span.newestId;
      let beforeId;
      for (; ; ) {
        const got = await page(chatId2, {
          afterId: span.newestId,
          ...beforeId !== void 0 && { beforeId }
        });
        await tellMessages(chatId2, got.messages, false);
        fetched += got.messages.length;
        for (const message of got.messages) {
          newest = Math.max(newest, message.messageId);
        }
        if (!got.more || got.oldestId === void 0) {
          break;
        }
        beforeId = got.oldestId;
      }
      span = { ...span, newestId: newest };
      deps.cache.setSpan(chatId2, span);
    }
    for (; ; ) {
      if (span?.start === true || since !== void 0 && span !== void 0 && span.oldestAt < since) {
        break;
      }
      const got = await page(chatId2, span === void 0 ? {} : { beforeId: span.oldestId });
      await tellMessages(chatId2, got.messages, false);
      fetched += got.messages.length;
      if (got.oldestId === void 0 || got.oldestAt === void 0) {
        if (span !== void 0) {
          span = { ...span, start: true };
          deps.cache.setSpan(chatId2, span);
        }
        break;
      }
      const newestId = span?.newestId ?? Math.max(got.oldestId, ...got.messages.map((m) => m.messageId));
      span = { newestId, oldestId: got.oldestId, oldestAt: got.oldestAt, start: !got.more };
      deps.cache.setSpan(chatId2, span);
      if (!got.more) {
        break;
      }
    }
    return { cached, fetched };
  }, "chat");
  try {
    for (const chatId2 of chats) {
      check();
      try {
        const done = await chat(chatId2);
        outcome.cached += done.cached;
        outcome.fetched += done.fetched;
        await tell({ kind: "chat-done", chatId: chatId2, ...done });
      } catch (error) {
        const code = telegramCode(error);
        if (error instanceof Cancelled || error instanceof Untold || code !== void 0 && FATAL.test(code)) {
          throw error;
        }
        if (deps.signal.aborted) {
          throw new Cancelled("the backfill was cancelled");
        }
        outcome.failedChats += 1;
        await tell({
          kind: "chat-failed",
          chatId: chatId2,
          error: code ?? error.message
        });
      }
    }
    await tell({ kind: "done" });
    return outcome;
  } catch (error) {
    const code = telegramCode(error);
    await deps.tell({ kind: "failed", error: code ?? error.message }).catch(() => void 0);
    throw error;
  }
}
var HISTORY_PAGE, STEP_BUDGET, FATAL, Cancelled, Untold;
var init_backfill = __esm({
  "src/envoy/backfill.ts"() {
    "use strict";
    init_ndjson();
    init_telegram();
    HISTORY_PAGE = 100;
    STEP_BUDGET = DEFAULT_MAX_LINE_LENGTH / 2;
    FATAL = /^(AUTH_KEY_UNREGISTERED|SESSION_REVOKED|SESSION_EXPIRED|AUTH_KEY_INVALID|USER_DEACTIVATED(_BAN)?|FROZEN_.*)$/;
    __name(floodSeconds, "floodSeconds");
    __name(pieces, "pieces");
    Cancelled = class extends Error {
      static {
        __name(this, "Cancelled");
      }
      name = "Cancelled";
    };
    Untold = class extends Error {
      static {
        __name(this, "Untold");
      }
      name = "Untold";
    };
    __name(runBackfill, "runBackfill");
  }
});

// src/envoy/cache.ts
function messageOf(row) {
  const from = row.from_id === null ? void 0 : {
    id: row.from_id,
    ...row.from_name !== null && { name: row.from_name },
    ...row.from_username !== null && { username: row.from_username },
    ...row.from_bot !== null && { bot: row.from_bot === 1 }
  };
  const noteKind = row.note_kind === "voice" || row.note_kind === "video_note" ? row.note_kind : void 0;
  return {
    chatId: row.chat_id,
    messageId: row.message_id,
    at: row.at,
    outgoing: row.outgoing === 1,
    ...row.chat_name !== null && { chatName: row.chat_name },
    ...row.chat_username !== null && { chatUsername: row.chat_username },
    ...row.chat_bot !== null && { chatBot: row.chat_bot === 1 },
    ...from !== void 0 && { from },
    kind: row.kind,
    text: row.text,
    ...row.edited_at !== null && { editedAt: row.edited_at },
    ...noteKind !== void 0 && {
      note: {
        kind: noteKind,
        ...row.duration !== null && { duration: row.duration },
        ...row.size !== null && { size: row.size },
        ...row.mime !== null && { mime: row.mime }
      }
    }
  };
}
var CACHE_SCHEMA_VERSION, MESSAGE_COLUMNS, MESSAGE_FIELDS, HistoryCache;
var init_cache = __esm({
  "src/envoy/cache.ts"() {
    "use strict";
    init_envoy();
    CACHE_SCHEMA_VERSION = 2;
    MESSAGE_COLUMNS = [
      ["chat_name", "TEXT"],
      ["chat_username", "TEXT"],
      ["chat_bot", "INTEGER"],
      ["from_name", "TEXT"],
      ["from_username", "TEXT"],
      ["from_bot", "INTEGER"],
      ["note_kind", "TEXT"],
      ["duration", "INTEGER"],
      ["size", "INTEGER"],
      ["mime", "TEXT"]
    ];
    MESSAGE_FIELDS = `chat_id, message_id, at, outgoing, from_id, kind, text, edited_at, chat_name,
  chat_username, chat_bot, from_name, from_username, from_bot, note_kind, duration, size, mime`;
    HistoryCache = class {
      static {
        __name(this, "HistoryCache");
      }
      #db;
      constructor(db) {
        this.#db = db;
        this.#migrate();
      }
      #migrate() {
        this.#db.exec("CREATE TABLE IF NOT EXISTS envoy_meta (key TEXT PRIMARY KEY, value INTEGER)");
        const row = this.#db.prepare("SELECT value FROM envoy_meta WHERE key = 'schema'").get();
        const version = row?.value ?? 0;
        if (version > CACHE_SCHEMA_VERSION) {
          throw new Error(
            `the account's cache is of a newer envoy (schema ${version}, this one knows ${CACHE_SCHEMA_VERSION})`
          );
        }
        if (version < 1) {
          this.#db.exec(`CREATE TABLE IF NOT EXISTS envoy_messages (
        chat_id INTEGER NOT NULL,
        message_id INTEGER NOT NULL,
        at INTEGER NOT NULL,
        outgoing INTEGER NOT NULL,
        from_id INTEGER,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        edited_at INTEGER,
        fetched_at INTEGER NOT NULL,
        PRIMARY KEY (chat_id, message_id)
      )`);
        }
        if (version < 2) {
          const present = new Set(
            this.#db.prepare("PRAGMA table_info(envoy_messages)").all().map(
              (column2) => column2.name
            )
          );
          for (const [name, type] of MESSAGE_COLUMNS) {
            if (!present.has(name)) {
              this.#db.exec(`ALTER TABLE envoy_messages ADD COLUMN ${name} ${type}`);
            }
          }
          this.#db.exec(`CREATE TABLE IF NOT EXISTS envoy_history (
        chat_id INTEGER PRIMARY KEY,
        newest_id INTEGER NOT NULL,
        oldest_id INTEGER NOT NULL,
        oldest_at INTEGER NOT NULL,
        start INTEGER NOT NULL
      )`);
        }
        if (version < CACHE_SCHEMA_VERSION) {
          this.#db.prepare("INSERT OR REPLACE INTO envoy_meta (key, value) VALUES ('schema', ?)").run(CACHE_SCHEMA_VERSION);
        }
      }
      /** Keeps fetched messages; a message fetched again replaces the older copy (a later edit). */
      put(messages, fetchedAt) {
        const insert = this.#db.prepare(
          `INSERT OR REPLACE INTO envoy_messages (${MESSAGE_FIELDS}, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const flag3 = /* @__PURE__ */ __name((value) => value === void 0 ? null : value ? 1 : 0, "flag");
        for (const message of messages) {
          insert.run(
            message.chatId,
            message.messageId,
            message.at,
            message.outgoing ? 1 : 0,
            message.from?.id ?? null,
            message.kind,
            message.text,
            message.editedAt ?? null,
            message.chatName ?? null,
            message.chatUsername ?? null,
            flag3(message.chatBot),
            message.from?.name ?? null,
            message.from?.username ?? null,
            flag3(message.from?.bot),
            message.note?.kind ?? null,
            message.note?.duration ?? null,
            message.note?.size ?? null,
            message.note?.mime ?? null,
            fetchedAt
          );
        }
      }
      /**
       * A chat's cached messages after a message id (oldest first), up to `throughId` when given, sent
       * at or after `since` when given.
       */
      after(chatId2, afterId, limit, bounds = {}) {
        const rows = this.#db.prepare(
          `SELECT ${MESSAGE_FIELDS} FROM envoy_messages
          WHERE chat_id = ? AND message_id > ? AND message_id <= ? AND at >= ?
          ORDER BY message_id LIMIT ?`
        ).all(
          chatId2,
          afterId,
          bounds.throughId ?? Number.MAX_SAFE_INTEGER,
          bounds.since ?? Number.MIN_SAFE_INTEGER,
          limit
        );
        return rows.map(messageOf);
      }
      /** A cached voice or video note, to download its file; undefined when the cache has none such. */
      note(chatId2, messageId) {
        const row = this.#db.prepare(
          `SELECT ${MESSAGE_FIELDS} FROM envoy_messages
          WHERE chat_id = ? AND message_id = ? AND note_kind IS NOT NULL`
        ).get(chatId2, messageId);
        return row === void 0 ? void 0 : messageOf(row).note;
      }
      /**
       * A cached message's kind when it is one whose file the envoy downloads
       * ({@link ENVOY_MEDIA_KINDS}); undefined when the cache has no such message.
       */
      media(chatId2, messageId) {
        const row = this.#db.prepare("SELECT kind FROM envoy_messages WHERE chat_id = ? AND message_id = ?").get(chatId2, messageId);
        return row !== void 0 && ENVOY_MEDIA_KINDS.includes(row.kind) ? row.kind : void 0;
      }
      /** A chat's fetched span; undefined when nothing of it was fetched yet. */
      span(chatId2) {
        const row = this.#db.prepare("SELECT newest_id, oldest_id, oldest_at, start FROM envoy_history WHERE chat_id = ?").get(chatId2);
        return row === void 0 ? void 0 : {
          newestId: row.newest_id,
          oldestId: row.oldest_id,
          oldestAt: row.oldest_at,
          start: row.start === 1
        };
      }
      /** Sets a chat's fetched span. */
      setSpan(chatId2, span) {
        this.#db.prepare(
          `INSERT OR REPLACE INTO envoy_history (chat_id, newest_id, oldest_id, oldest_at, start)
          VALUES (?, ?, ?, ?, ?)`
        ).run(chatId2, span.newestId, span.oldestId, span.oldestAt, span.start ? 1 : 0);
      }
      /** How many messages the cache holds, for the status. */
      count() {
        const row = this.#db.prepare("SELECT COUNT(*) AS n FROM envoy_messages").get();
        return Number(row.n);
      }
      /** Forgets what the cache holds (a log out). */
      clear() {
        this.#db.exec("DELETE FROM envoy_messages");
        this.#db.exec("DELETE FROM envoy_history");
      }
    };
    __name(messageOf, "messageOf");
  }
});

// src/envoy/logins.ts
var Conversation, Logins;
var init_logins = __esm({
  "src/envoy/logins.ts"() {
    "use strict";
    init_config();
    Conversation = class {
      static {
        __name(this, "Conversation");
      }
      account;
      controller = new AbortController();
      #steps = [];
      #waiter;
      #answer;
      ended = false;
      constructor(account) {
        this.account = account;
      }
      push(step) {
        if (this.#waiter !== void 0) {
          const waiter = this.#waiter;
          this.#waiter = void 0;
          waiter(step);
          return;
        }
        if (step.kind === "qr") {
          const at = this.#steps.findIndex((each) => each.kind === "qr");
          if (at >= 0) {
            this.#steps.splice(at, 1);
          }
        }
        this.#steps.push(step);
      }
      next() {
        const step = this.#steps.shift();
        if (step !== void 0) {
          return Promise.resolve(step);
        }
        if (this.ended) {
          return Promise.resolve({ kind: "failed", error: "the login has ended" });
        }
        if (this.#waiter !== void 0) {
          return Promise.reject(new Error("the login's next step is awaited already"));
        }
        return new Promise((resolve) => {
          this.#waiter = resolve;
        });
      }
      ask(ask, hint, retry) {
        if (this.controller.signal.aborted) {
          return Promise.reject(new Error("the login was cancelled"));
        }
        return new Promise((resolve, reject) => {
          this.#answer = { resolve, reject };
          this.push({
            kind: "ask",
            ask,
            ...hint !== void 0 && hint !== "" && { hint },
            ...retry === true && { retry }
          });
        });
      }
      /** Whether the flow waits for an answer now. */
      get asking() {
        return this.#answer !== void 0;
      }
      answer(text3) {
        const pending = this.#answer;
        if (pending === void 0) {
          throw new Error("the login asks nothing now");
        }
        this.#answer = void 0;
        pending.resolve(new Secret(text3));
      }
      cancel() {
        this.controller.abort();
        const pending = this.#answer;
        this.#answer = void 0;
        pending?.reject(new Error("the login was cancelled"));
      }
    };
    Logins = class {
      static {
        __name(this, "Logins");
      }
      #logins = /* @__PURE__ */ new Map();
      /** Whether a login of this account is under way. */
      busy(account) {
        return [...this.#logins.values()].some((each) => each.account === account && !each.ended);
      }
      /**
       * Starts a login: `flow` runs with its channel and ends in a `done` or `failed` step; the
       * login's id is the client's, unique among those under way.
       */
      start(login2, account, flow) {
        if (this.#logins.has(login2)) {
          throw new Error(`a login ${login2} is under way already`);
        }
        if (this.busy(account)) {
          throw new Error(`account ${account} is being logged in already`);
        }
        const conversation = new Conversation(account);
        this.#logins.set(login2, conversation);
        const channel = {
          qr: /* @__PURE__ */ __name((url, expires) => conversation.push({ kind: "qr", url, expires }), "qr"),
          ask: /* @__PURE__ */ __name((ask, hint, retry) => conversation.ask(ask, hint, retry), "ask"),
          signal: conversation.controller.signal
        };
        void flow(channel).catch((error) => ({ kind: "failed", error: error.message })).then((last) => {
          conversation.ended = true;
          conversation.push(last);
        });
      }
      #get(login2) {
        const conversation = this.#logins.get(login2);
        if (conversation === void 0) {
          throw new Error(`there is no login ${login2} under way`);
        }
        return conversation;
      }
      /** The login's next step; a `done` or `failed` one ends it. */
      async next(login2) {
        const step = await this.#get(login2).next();
        if (step.kind === "done" || step.kind === "failed") {
          this.#logins.delete(login2);
        }
        return step;
      }
      answer(login2, text3) {
        this.#get(login2).answer(text3);
      }
      /** Ends a login; nothing when there is none. */
      cancel(login2) {
        const conversation = this.#logins.get(login2);
        if (conversation === void 0) {
          return;
        }
        conversation.cancel();
        this.#logins.delete(login2);
      }
      cancelAll() {
        for (const login2 of [...this.#logins.keys()]) {
          this.cancel(login2);
        }
      }
    };
  }
});

// src/envoy/peer-action.ts
async function call(deps, method, chatId2, fn) {
  let waited = false;
  for (; ; ) {
    try {
      const result = await fn();
      await deps.audit({ method, chatId: chatId2, outcome: "done" });
      return result;
    } catch (error) {
      const code = telegramCode(error);
      const seconds = floodSeconds(code);
      if (seconds !== void 0 && !waited) {
        waited = true;
        await deps.audit({ method, chatId: chatId2, outcome: "flood-waited" });
        deps.floodWait?.(seconds);
        await deps.sleep(seconds * 1e3);
        continue;
      }
      await deps.audit({
        method,
        chatId: chatId2,
        outcome: error instanceof UnknownPeerError ? UNKNOWN_PEER : code ?? "failed"
      });
      throw error;
    }
  }
}
function failure(error) {
  if (error instanceof UnknownPeerError) {
    return { code: UNKNOWN_PEER, error: error.message };
  }
  const code = telegramCode(error);
  return code === void 0 ? { code: "failed", error: error.message } : { code, error: `Telegram answered ${code}` };
}
function unknownPeer(chatId2, tried) {
  const how = tried.length === 0 ? " (nothing to look them up by)" : ` (${tried.join("; ")})`;
  return {
    code: UNKNOWN_PEER,
    error: `the account's session doesn't know user ${chatId2} (no access hash stored) and couldn't look them up${how}: opening the chat in the account's Telegram app lets it`
  };
}
async function ensurePeer(deps, run2) {
  if (await deps.client.knowsUser(run2.chatId)) {
    return void 0;
  }
  const tried = [];
  const { messageId, username } = run2;
  if (messageId !== void 0) {
    try {
      const found2 = await call(
        deps,
        "messages.getMessages",
        run2.chatId,
        () => deps.client.resolveByMessage(run2.chatId, messageId)
      );
      if (found2) {
        return void 0;
      }
      tried.push(`message ${messageId} is no message of this chat`);
    } catch (error) {
      const code = telegramCode(error);
      if (code !== void 0 && FATAL.test(code)) {
        return { code, error: `looking up message ${messageId} failed: ${code}` };
      }
      tried.push(`looking up message ${messageId} failed${code === void 0 ? "" : `: ${code}`}`);
    }
  }
  if (username === void 0) {
    return unknownPeer(run2.chatId, tried);
  }
  let found;
  try {
    found = await call(
      deps,
      "contacts.resolveUsername",
      run2.chatId,
      () => deps.client.resolveUsername(username)
    );
  } catch (error) {
    const code = telegramCode(error);
    tried.push(`looking up @${username} failed${code === void 0 ? "" : `: ${code}`}`);
    return { ...unknownPeer(run2.chatId, tried), code: code ?? UNKNOWN_PEER };
  }
  if (found !== run2.chatId) {
    tried.push(`@${username} ${found === void 0 ? "names no user" : "names someone else now"}`);
    return unknownPeer(run2.chatId, tried);
  }
  return void 0;
}
async function runPeerAction(deps, run2) {
  const { chatId: chatId2 } = run2;
  let missing;
  try {
    missing = await ensurePeer(deps, run2);
  } catch (error) {
    missing = failure(error);
  }
  if (missing !== void 0) {
    return {
      results: run2.actions.map((action) => ({ action, outcome: "failed", ...missing }))
    };
  }
  const results = [];
  let fatal;
  for (const action of run2.actions) {
    if (fatal !== void 0) {
      const code = telegramCode(fatal) ?? "failed";
      results.push({
        action,
        outcome: "failed",
        code,
        error: `not tried: the account's login is gone (${code})`
      });
      continue;
    }
    try {
      switch (action) {
        case "report-spam": {
          const settings = await call(
            deps,
            "messages.getPeerSettings",
            chatId2,
            () => deps.client.peerSettings(chatId2)
          );
          const method = settings.reportSpam ? "messages.reportSpam" : "account.reportPeer";
          await call(
            deps,
            method,
            chatId2,
            () => settings.reportSpam ? deps.client.reportSpam(chatId2) : deps.client.reportPeerSpam(chatId2)
          );
          results.push({ action, outcome: "done", method });
          break;
        }
        case "block":
          await call(deps, "contacts.block", chatId2, () => deps.client.block(chatId2));
          results.push({ action, outcome: "done", method: "contacts.block" });
          break;
        case "delete-history":
          await call(
            deps,
            "messages.deleteHistory",
            chatId2,
            () => deps.client.deleteHistory(chatId2, run2.revoke === true)
          );
          results.push({ action, outcome: "done", method: "messages.deleteHistory" });
          break;
        case "unblock":
          await call(deps, "contacts.unblock", chatId2, () => deps.client.unblock(chatId2));
          results.push({ action, outcome: "done", method: "contacts.unblock" });
          break;
      }
    } catch (error) {
      results.push({ action, outcome: "failed", ...failure(error) });
      const code = telegramCode(error);
      if (code !== void 0 && FATAL.test(code)) {
        fatal = error;
      }
    }
  }
  return { results, ...fatal !== void 0 && { fatal } };
}
var UNKNOWN_PEER;
var init_peer_action = __esm({
  "src/envoy/peer-action.ts"() {
    "use strict";
    init_backfill();
    init_telegram();
    UNKNOWN_PEER = "UNKNOWN_PEER";
    __name(call, "call");
    __name(failure, "failure");
    __name(unknownPeer, "unknownPeer");
    __name(ensurePeer, "ensurePeer");
    __name(runPeerAction, "runPeerAction");
  }
});

// src/envoy/envoy.ts
import { createServer } from "node:net";
import path9 from "node:path";
function sleepFor(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop2);
      resolve();
    }, ms);
    const stop2 = /* @__PURE__ */ __name(() => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    }, "stop");
    signal.addEventListener("abort", stop2, { once: true });
  });
}
function serveEnvoy(server, envoy, options) {
  let stopping = false;
  server.on("connection", (socket) => {
    const decoder = new NdjsonDecoder(64 * 1024);
    socket.setEncoding("utf8");
    socket.on("error", () => socket.destroy());
    const write = /* @__PURE__ */ __name((reply) => {
      if (!socket.destroyed) {
        socket.write(envoyLine(reply));
      }
    }, "write");
    socket.on("data", (chunk) => {
      let values;
      try {
        values = decoder.push(chunk);
      } catch {
        options.log("a client sent what is not a request; closing its connection");
        socket.destroy();
        return;
      }
      for (const value of values) {
        const request = parseEnvoyRequest(value);
        if (request === void 0) {
          const unknown = unknownEnvoyRequestOf(value);
          if (unknown !== void 0) {
            write({
              id: unknown.id,
              ok: false,
              error: `this envoy doesn't know the request ${unknown.type}`
            });
            continue;
          }
          options.log("a client sent what is not a request; closing its connection");
          socket.destroy();
          return;
        }
        if (stopping) {
          write({ id: request.id, ok: false, error: "the envoy is stopping" });
          continue;
        }
        if (request.type === "stop") {
          stopping = true;
          options.log("asked to stop");
          void envoy.stop().then(() => {
            write({ id: request.id, ok: true, type: "stop" });
            socket.end(() => options.onStop());
          });
          continue;
        }
        let answered = false;
        const gone = /* @__PURE__ */ __name(() => {
          if (!answered) {
            envoy.abandon(request.login);
          }
        }, "gone");
        const waits = request.type === "login-start" || request.type === "login-next";
        if (waits) {
          socket.once("close", gone);
        }
        void envoy.handle(request).then((reply) => {
          answered = true;
          if (waits) {
            socket.off("close", gone);
          }
          write(reply);
        });
      }
    });
  });
}
function envoyServer() {
  return createServer();
}
function linkedUser(account) {
  return account.state.state === "logged-in" || account.state.state === "flood-wait" ? account.userId : void 0;
}
var STATE_OF_CODE, Envoy;
var init_envoy2 = __esm({
  "src/envoy/envoy.ts"() {
    "use strict";
    init_config();
    init_envoy();
    init_ndjson();
    init_traces();
    init_audit();
    init_backfill();
    init_cache();
    init_logins();
    init_peer_action();
    init_telegram();
    __name(sleepFor, "sleepFor");
    STATE_OF_CODE = {
      AUTH_KEY_UNREGISTERED: "revoked",
      SESSION_REVOKED: "revoked",
      SESSION_EXPIRED: "revoked",
      AUTH_KEY_INVALID: "revoked",
      USER_DEACTIVATED: "deactivated",
      USER_DEACTIVATED_BAN: "deactivated",
      FROZEN_METHOD_INVALID: "frozen",
      FROZEN_PARTICIPANT_MISSING: "frozen"
    };
    Envoy = class {
      static {
        __name(this, "Envoy");
      }
      #deps;
      #accounts = /* @__PURE__ */ new Map();
      #logins = new Logins();
      /** The logins started from a bot, by id: their account and bot (answers come only from there). */
      #botLogins = /* @__PURE__ */ new Map();
      /** The backfills under way, by run: their account and bot, and how to stop them. */
      #backfills = /* @__PURE__ */ new Map();
      #warnings = [];
      #library;
      #sync = Promise.resolve();
      /** The rename journal's edits, one at a time. */
      #journal = Promise.resolve();
      /** The accounts whose links were handed pending renames. */
      #renaming = /* @__PURE__ */ new Set();
      #stopped = false;
      constructor(deps) {
        this.#deps = deps;
      }
      get #now() {
        return (this.#deps.now ?? Date.now)();
      }
      /**
       * Reads `envoy.yaml` again and brings the accounts in line: new ones start, removed ones stop,
       * changed ones start again; the links follow their `bots:`. One at a time.
       */
      sync() {
        const next = this.#sync.then(() => this.#syncNow());
        this.#sync = next.catch(() => void 0);
        return next;
      }
      async #syncNow() {
        if (this.#stopped) {
          return;
        }
        try {
          await this.#journalEdit(async (records) => {
            for (const record of records) {
              await this.#finishFiles(record);
            }
            return records;
          });
        } catch (error) {
          this.#deps.log(`finishing a rename: ${error.message}`);
        }
        let file;
        try {
          file = await this.#readFile();
        } catch (error) {
          this.#warnings = [error.message];
          return;
        }
        this.#warnings = file.warnings;
        for (const [name, account] of this.#accounts) {
          if (!file.accounts.has(name)) {
            this.#accounts.delete(name);
            this.#deps.links?.set(name, [], void 0, { state: "logged-out" });
            await account.busy;
            await account.client?.close().catch(() => void 0);
            this.#deps.log(`account ${name}: no longer in ${this.#deps.paths.file}; stopped`);
          }
        }
        for (const config of file.accounts.values()) {
          const held = this.#accounts.get(config.name);
          if (held !== void 0 && held.config.apiId === config.apiId) {
            held.config = config;
            this.#deps.links?.set(config.name, config.bots, linkedUser(held), held.state);
            if (held.state.state === "unavailable" && held.problem !== void 0) {
              await this.#run(held, () => this.#start(held));
            }
            continue;
          }
          if (held !== void 0) {
            await held.busy;
            await held.client?.close().catch(() => void 0);
          }
          const account = {
            config,
            state: { state: "logged-out" },
            busy: Promise.resolve()
          };
          this.#accounts.set(config.name, account);
          await this.#run(account, () => this.#start(account));
        }
      }
      /**
       * The owner's setup from a bot's `/envoy` (docs/envoy.md#setting-it-up): the account written
       * into `envoy.yaml` (made when there is none, mode 600; its comments and other accounts kept),
       * with this bot among its `bots`, then the accounts synced and the link to the bot waited for.
       * In turn with the syncs, so a hand edit and this don't cross. The account's folder is made
       * (mode 700) for its audit log, which records the addition.
       */
      async addAccount(account, bot, apiId) {
        if (this.#stopped) {
          throw new EnvoyError("the envoy is stopping");
        }
        const edit = this.#sync.then(async () => {
          const { file } = this.#deps.paths;
          const facts = await this.#deps.files.facts(file);
          if (facts !== void 0) {
            const loose = this.#loose(facts, "file", 18);
            if (loose !== void 0) {
              throw new EnvoyError(`${file} ${loose} (chmod 600 ${file})`);
            }
          }
          const text3 = facts === void 0 ? "" : await this.#deps.files.read(file) ?? "";
          const edited = addAccountToEnvoyFile(text3, file, {
            account,
            bot,
            ...apiId !== void 0 && { apiId }
          });
          if (edited.changed) {
            await this.#deps.files.mkdir(path9.dirname(file));
            await this.#deps.files.write(file, edited.text);
            this.#deps.log(
              `account ${account}: ${edited.created ? "added" : `${bot} added to its bots`} from ${bot}'s /envoy`
            );
          }
          return edited;
        });
        this.#sync = edit.then(
          () => void 0,
          () => void 0
        );
        const { created, changed } = await edit;
        await this.sync();
        if (changed) {
          const files = accountFiles(this.#deps.paths, account);
          await this.#deps.files.mkdir(files.dir).catch(() => void 0);
          await this.#audit(account, {
            action: created ? "add" : "add-bot",
            by: { kind: "bot", bot },
            outcome: "done"
          });
        }
        const link = await this.#deps.links?.settled(account, bot) ?? {
          bot,
          state: "waiting",
          reason: "the envoy links nowhere"
        };
        return { created, link };
      }
      /** Runs one account's work after the work before it. */
      #run(account, work) {
        const next = account.busy.then(work);
        account.busy = next.catch(() => void 0);
        return next;
      }
      /** `envoy.yaml`, after checking that only its user can change it; none: no accounts. */
      async #readFile() {
        const { file } = this.#deps.paths;
        const facts = await this.#deps.files.facts(file);
        if (facts === void 0) {
          return { accounts: /* @__PURE__ */ new Map(), warnings: [] };
        }
        const loose = this.#loose(facts, "file", 18);
        if (loose !== void 0) {
          throw new EnvoyError(`${file} ${loose} (chmod 600 ${file})`);
        }
        const text3 = await this.#deps.files.read(file) ?? "";
        return parseEnvoyFile(text3, file);
      }
      /**
       * Starts an account: its folder checked, and, when it has a database (it was logged in), its
       * client opened and asked who it is, in a span of its own.
       */
      async #start(account) {
        const name = account.config.name;
        await this.#stopBackfills(name);
        await account.client?.close().catch(() => void 0);
        delete account.client;
        delete account.cache;
        delete account.userId;
        delete account.username;
        delete account.problem;
        const files = accountFiles(this.#deps.paths, name);
        const loggedIn = await this.#deps.files.facts(files.database) !== void 0;
        const problem = await this.#problem(files, { apiHash: loggedIn });
        if (problem !== void 0) {
          account.problem = problem;
          this.#setState(account, { state: "unavailable" });
          this.#deps.log(`account ${name}: ${problem}`);
          return;
        }
        if (!loggedIn) {
          this.#setState(account, { state: "logged-out" });
          return;
        }
        const tracer = this.#deps.tracer;
        const span = tracer?.start("account start", {
          kind: "internal",
          parent: null,
          attributes: { "teleclaude.envoy.account": name }
        });
        const work = /* @__PURE__ */ __name(async () => {
          let client;
          try {
            client = await this.#open(account, files);
            const me = await client.me();
            account.client = client;
            account.userId = me.id;
            if (me.username === void 0) {
              delete account.username;
            } else {
              account.username = me.username;
            }
            account.cache = new HistoryCache(await client.database());
            this.#setState(account, { state: "logged-in" });
          } catch (error) {
            await client?.close().catch(() => void 0);
            this.#failed(account, error);
          }
          span?.setAttribute("teleclaude.envoy.state", account.state.state);
        }, "work");
        try {
          await (span === void 0 || tracer === void 0 ? work() : tracer.run(span, work));
        } finally {
          span?.end();
        }
      }
      /** An account whose client failed: its state from Telegram's answer, or unavailable. */
      #failed(account, error) {
        const code = telegramCode(error);
        const name = account.config.name;
        if (code !== void 0) {
          const state = STATE_OF_CODE[code];
          if (state !== void 0) {
            this.#setState(account, { state });
            this.#deps.log(`account ${name}: Telegram answered ${code}: ${state}`);
            if (state === "revoked") {
              void this.#audit(name, { action: "revoked", by: { kind: "envoy" }, outcome: code });
            }
            return;
          }
          const wait = /^(?:FLOOD_WAIT|FLOOD_PREMIUM_WAIT)_(\d+)$/.exec(code);
          if (wait !== null) {
            this.#setState(account, {
              state: "flood-wait",
              until: this.#now + Number(wait[1]) * 1e3
            });
            this.#deps.log(`account ${name}: Telegram asks to wait ${wait[1]} s`);
            return;
          }
          account.problem = `Telegram answered ${code}`;
        } else {
          account.problem = error.message;
        }
        this.#setState(account, { state: "unavailable" });
        this.#deps.log(`account ${name}: ${account.problem}`);
      }
      async #open(account, files) {
        let library;
        try {
          library = await this.#deps.library();
          this.#library = void 0;
        } catch (error) {
          this.#library = error.message;
          throw error;
        }
        const hash = (await this.#deps.files.read(files.apiHash))?.trim() ?? "";
        if (!API_HASH.test(hash)) {
          throw new EnvoyError(`${files.apiHash} holds no api_hash (32 hex digits)`);
        }
        return library.open({
          apiId: account.config.apiId,
          apiHash: new Secret(hash),
          database: files.database,
          calls: this.#calls(account.config.name),
          log: this.#deps.log
        });
      }
      /** The span of each MTProto call of an account (`mtproto <method>`). */
      #calls(account) {
        return (method) => {
          const tracer = this.#deps.tracer;
          const span = tracer?.start(`mtproto ${method}`, {
            kind: "client",
            attributes: {
              "rpc.system": "telegram",
              "rpc.method": method,
              "teleclaude.envoy.account": account
            }
          });
          let waited = 0;
          return {
            floodWait: /* @__PURE__ */ __name((seconds) => {
              waited += seconds;
              span?.setAttribute("teleclaude.telegram.flood_wait_s", waited);
            }, "floodWait"),
            end: /* @__PURE__ */ __name((outcome) => {
              span?.setAttribute("teleclaude.outcome", outcome);
              if (outcome !== "ok") {
                span?.setAttribute("error.type", outcome);
                span?.fail(outcome);
              }
              span?.end();
            }, "end")
          };
        };
      }
      #setState(account, state) {
        const before = account.state;
        account.state = state;
        const name = account.config.name;
        this.#deps.links?.set(name, account.config.bots, linkedUser(account), state);
        if (before.state !== state.state || before.until !== state.until) {
          this.#deps.links?.state(name, state);
        }
      }
      /**
       * Why an account's folder and files can't be used, or undefined: the envoy's folder not
       * changeable by others, the account's folder and each of its files the user's own, no link,
       * closed to others. `apiHash`: a missing api_hash counts (it doesn't before a login).
       */
      async #problem(files, need) {
        const { paths } = this.#deps;
        const base = await this.#deps.files.facts(paths.dir);
        if (base === void 0) {
          return need.apiHash ? `there is no ${paths.dir}` : void 0;
        }
        const baseLoose = this.#loose(base, "dir", 18);
        if (baseLoose !== void 0) {
          return `${paths.dir} ${baseLoose} (chmod 700 ${paths.dir})`;
        }
        const dir = await this.#deps.files.facts(files.dir);
        if (dir === void 0) {
          return need.apiHash ? `there is no ${files.dir}` : void 0;
        }
        const dirLoose = this.#loose(dir, "dir", 63);
        if (dirLoose !== void 0) {
          return `${files.dir} ${dirLoose} (chmod 700 ${files.dir})`;
        }
        for (const file of [
          files.apiHash,
          files.database,
          `${files.database}-wal`,
          `${files.database}-shm`,
          files.audit
        ]) {
          const facts = await this.#deps.files.facts(file);
          if (facts === void 0) {
            if (file === files.apiHash && need.apiHash) {
              return `there is no ${file} (teleclaude envoy login asks for it)`;
            }
            continue;
          }
          const loose = this.#loose(facts, "file", 63);
          if (loose !== void 0) {
            return `${file} ${loose} (chmod 600 ${file})`;
          }
        }
        return void 0;
      }
      /** What is wrong with a path's kind, owner or mode (`forbidden`: the bits others may not have). */
      #loose(facts, kind, forbidden) {
        if (facts.kind !== kind) {
          return kind === "file" ? "is not a plain file" : "is not a folder";
        }
        if (facts.uid !== this.#deps.uid) {
          return "belongs to another user";
        }
        if ((facts.mode & forbidden) !== 0) {
          return forbidden === 63 ? "is open to other users" : "can be changed by other users";
        }
        return void 0;
      }
      async #audit(account, entry) {
        const file = accountFiles(this.#deps.paths, account).audit;
        try {
          await this.#deps.files.append(
            file,
            auditLine({ at: new Date(this.#now).toISOString(), account, ...entry })
          );
        } catch (error) {
          this.#deps.log(
            `account ${account}: writing the audit log failed: ${error.code ?? error.message}`
          );
        }
      }
      /** The accounts, their states and links; never a secret. */
      status() {
        const accounts = [...this.#accounts.values()].map((account) => ({
          name: account.config.name,
          apiId: account.config.apiId,
          bots: account.config.bots,
          state: account.state.state,
          ...account.state.until !== void 0 && { until: account.state.until },
          ...account.userId !== void 0 && { userId: account.userId },
          ...account.username !== void 0 && { username: account.username },
          ...account.problem !== void 0 && { problem: account.problem },
          links: this.#deps.links?.info(account.config.name) ?? []
        }));
        return {
          id: 0,
          ok: true,
          type: "status",
          version: this.#deps.version,
          ...this.#library !== void 0 && { library: this.#library },
          accounts,
          warnings: this.#warnings
        };
      }
      /**
       * A login's flow: the account's folder made (mode 700) and checked, its api_hash asked for when
       * it has none, then the library's flow. It ends in a `done` step (the account started, its
       * links made) or a `failed` one (the database it made removed). Each in a span, `login <method>`.
       * `by`: who started it, on the host or from a bot's dialogue.
       */
      async #login(account, method, channel, parent, by) {
        const name = account.config.name;
        const tracer = this.#deps.tracer;
        const span = tracer?.start(`login ${method}`, {
          kind: "internal",
          ...parent !== void 0 && { parent },
          attributes: {
            "teleclaude.envoy.account": name,
            "teleclaude.envoy.login.method": method,
            "teleclaude.envoy.by": by.kind,
            ...by.kind === "bot" && { "teleclaude.bot": by.bot }
          }
        });
        const flow = /* @__PURE__ */ __name(async () => {
          const files = accountFiles(this.#deps.paths, name);
          await this.#deps.files.mkdir(files.dir);
          const problem = await this.#problem(files, { apiHash: false });
          if (problem !== void 0) {
            throw new EnvoyError(problem);
          }
          if (await this.#deps.files.facts(files.apiHash) === void 0) {
            let retry = false;
            for (; ; ) {
              const hash = (await channel.ask("api-hash", void 0, retry)).reveal().trim();
              if (API_HASH.test(hash)) {
                await this.#deps.files.write(files.apiHash, `${hash}
`);
                break;
              }
              retry = true;
            }
          }
          await this.#removeDatabase(files);
          const client = await this.#open(account, files);
          const prompts = {
            qr: /* @__PURE__ */ __name((url, expires) => channel.qr(url, expires), "qr"),
            ask: /* @__PURE__ */ __name((ask, hint, retry) => channel.ask(ask, hint, retry), "ask"),
            signal: channel.signal
          };
          try {
            const user = method === "qr" ? await client.loginQr(prompts) : await client.loginPhone(prompts);
            account.client = client;
            account.userId = user.id;
            if (user.username === void 0) {
              delete account.username;
            } else {
              account.username = user.username;
            }
            delete account.problem;
            account.cache = new HistoryCache(await client.database());
          } catch (error) {
            await client.close().catch(() => void 0);
            await this.#removeDatabase(files).catch(() => void 0);
            throw error;
          }
          this.#setState(account, { state: "logged-in" });
          return { kind: "done", userId: account.userId };
        }, "flow");
        let outcome = "done";
        try {
          const step = await (span === void 0 || tracer === void 0 ? flow() : tracer.run(span, flow));
          this.#deps.log(`account ${name}: logged in (${method})`);
          return step;
        } catch (error) {
          outcome = channel.signal.aborted ? "cancelled" : telegramCode(error) ?? error.name ?? "failed";
          this.#deps.log(`account ${name}: the login (${method}) ended: ${outcome}`);
          span?.setAttribute("error.type", outcome);
          span?.fail(outcome);
          const code = telegramCode(error);
          return {
            kind: "failed",
            error: channel.signal.aborted ? "the login was cancelled" : code !== void 0 ? `Telegram answered ${code}` : error.message
          };
        } finally {
          span?.setAttribute("teleclaude.outcome", outcome);
          span?.end();
          await this.#audit(name, { action: "login", method, by, outcome });
        }
      }
      async #removeDatabase(files) {
        for (const file of [files.database, `${files.database}-wal`, `${files.database}-shm`]) {
          await this.#deps.files.remove(file);
        }
      }
      /** Logs an account out: `auth.logOut` (when it is logged in), its database removed. */
      async #logout(account, by) {
        const name = account.config.name;
        const files = accountFiles(this.#deps.paths, name);
        let outcome = "done";
        await this.#stopBackfills(name);
        let client = account.client;
        try {
          if (client === void 0 && await this.#deps.files.facts(files.database) !== void 0) {
            client = await this.#open(account, files).catch(() => void 0);
          }
          if (client !== void 0) {
            try {
              await client.logOut();
            } catch (error) {
              outcome = telegramCode(error) ?? "failed";
            }
            await client.close().catch(() => void 0);
          }
          delete account.client;
          delete account.cache;
          delete account.userId;
          await this.#removeDatabase(files);
          this.#setState(account, { state: "logged-out" });
          this.#deps.log(`account ${name}: logged out (${outcome})`);
        } finally {
          await this.#audit(name, { action: "logout", by, outcome });
        }
      }
      /** A connection waiting for a login closed: nobody waits for it, so it ends. */
      abandon(login2) {
        this.#logins.cancel(login2);
      }
      /**
       * An event a bot's switchboard pushed on an account's link (docs/design/user-login.md#logging-in):
       * the owner's login from the bot's dialogue, an answer to its question (a secret: it goes to the
       * login, nowhere else), its cancel, or a logout. Anything else is logged and dropped; an event
       * naming another account than its link's, or a login another link started, is refused.
       */
      linkEvent(account, bot, value, trace) {
        const event = parseEnvoyLinkEvent(value);
        if (event === void 0) {
          const type = value?.type;
          this.#deps.log(
            `account ${account}: ${bot}'s switchboard sent an event the envoy doesn't take (${typeof type === "string" ? type.slice(0, 40) : "?"})`
          );
          return;
        }
        const parent = trace === void 0 ? void 0 : parseTraceContext(trace.traceparent, trace.tracestate);
        switch (event.type) {
          case "envoy-login":
            if (event.account === account) {
              void this.#botLogin(account, bot, event.login, event.method, parent);
            }
            return;
          case "envoy-login-answer": {
            const held = this.#botLogins.get(event.login);
            if (held?.account !== account || held.bot !== bot) {
              return;
            }
            try {
              this.#logins.answer(event.login, event.answer);
            } catch (error) {
              this.#deps.log(`account ${account}: an answer from ${bot}: ${error.message}`);
            }
            return;
          }
          case "envoy-login-cancel": {
            const held = this.#botLogins.get(event.login);
            if (held?.account === account && held.bot === bot) {
              this.#logins.cancel(event.login);
            }
            return;
          }
          case "envoy-logout": {
            const held = this.#accounts.get(account);
            if (event.account !== account || held === void 0) {
              return;
            }
            const tracer = this.#deps.tracer;
            const logout2 = /* @__PURE__ */ __name(() => this.#run(held, () => this.#logout(held, { kind: "bot", bot })), "logout");
            void (tracer === void 0 || !tracer.enabled ? logout2() : tracer.withSpan(
              "logout",
              {
                kind: "server",
                parent: parent ?? null,
                attributes: {
                  "teleclaude.envoy.request": "envoy-logout",
                  "teleclaude.envoy.account": account,
                  "teleclaude.envoy.by": "bot",
                  "teleclaude.bot": bot
                }
              },
              logout2
            )).catch((error) => {
              this.#deps.log(
                `account ${account}: the logout from ${bot} failed: ${error.message}`
              );
            });
            return;
          }
          case "envoy-history":
            if (event.account === account) {
              this.#backfill(account, bot, event.run, event.chats, event.since, parent);
            }
            return;
          case "envoy-history-cancel": {
            const held = this.#backfills.get(event.run);
            if (held?.account === account && held.bot === bot) {
              held.abort.abort();
            }
            return;
          }
          case "envoy-media":
            if (event.account === account) {
              void this.#downloadMedia(account, bot, event, parent);
            }
            return;
          case "envoy-peer-action":
            if (event.account === account) {
              void this.#peerAction(account, bot, event, parent);
            }
            return;
        }
      }
      /**
       * A spam flag's block and report, on the owner's press (docs/design/spam-filter.md#the-request):
       * on a logged-in account whose bots include this one, the steps carried out in order and told
       * back with `account-peer-action`. Each call is audited, by the bot and the owner's press; it
       * runs in a server span, the child of the switchboard's, and each MTProto call's span is its
       * child. Never a message's text, only ids.
       */
      async #peerAction(name, bot, event, parent) {
        const by = { kind: "bot", bot, press: event.by.press, userId: event.by.userId };
        const tell = /* @__PURE__ */ __name((results2, error) => this.#tellBot(name, bot, {
          type: "account-peer-action",
          request: event.request,
          results: results2,
          ...error !== void 0 && { error }
        }).catch(
          (failure2) => this.#deps.log(
            `account ${name}: a block and report's outcome couldn't be told to ${bot}: ${failure2.message}`
          )
        ), "tell");
        const refuse = /* @__PURE__ */ __name(async (error) => {
          await this.#audit(name, {
            action: "peer-action",
            chatId: event.chatId,
            by,
            outcome: "refused"
          });
          this.#deps.log(`account ${name}: a block and report from ${bot} refused: ${error}`);
          await tell([], error);
        }, "refuse");
        const account = this.#accounts.get(name);
        if (this.#stopped || account === void 0 || !account.config.bots.includes(bot)) {
          await refuse(`there is no account ${name} for ${bot} in ${this.#deps.paths.file}`);
          return;
        }
        const client = account.client;
        if (account.state.state !== "logged-in" || client === void 0) {
          await refuse(`account ${name} isn't logged in (${account.state.state})`);
          return;
        }
        if (event.chatId === account.userId) {
          await refuse("the account's own chat is no one to block or report");
          return;
        }
        const tracer = this.#deps.tracer;
        const span = tracer?.start("peer action", {
          kind: "server",
          parent: parent ?? null,
          attributes: {
            "teleclaude.envoy.request": "envoy-peer-action",
            "teleclaude.envoy.account": name,
            "teleclaude.envoy.by": "bot",
            "teleclaude.bot": bot,
            "teleclaude.envoy.peer_action.actions": event.actions.join(",")
          }
        });
        let waited = 0;
        const sleep = this.#deps.sleep ?? sleepFor;
        const work = /* @__PURE__ */ __name(() => runPeerAction(
          {
            client,
            audit: /* @__PURE__ */ __name((call2) => this.#audit(name, {
              action: call2.method,
              chatId: call2.chatId,
              by,
              outcome: call2.outcome
            }), "audit"),
            sleep: /* @__PURE__ */ __name((ms) => sleep(ms, new AbortController().signal), "sleep"),
            floodWait: /* @__PURE__ */ __name((seconds) => {
              waited += seconds;
              span?.setAttribute("teleclaude.telegram.flood_wait_s", waited);
            }, "floodWait")
          },
          {
            chatId: event.chatId,
            actions: event.actions,
            ...event.revoke === true && { revoke: true },
            ...event.messageId !== void 0 && { messageId: event.messageId },
            ...event.username !== void 0 && { username: event.username }
          }
        ), "work");
        this.#deps.log(
          `account ${name}: a block and report (${event.actions.join(", ")}) for ${bot}, on the owner's press`
        );
        let results;
        try {
          const outcome = await (span === void 0 || tracer === void 0 ? work() : tracer.run(span, work));
          results = outcome.results;
          if (outcome.fatal !== void 0) {
            this.#failed(account, outcome.fatal);
          }
        } catch (error) {
          const code = telegramCode(error) ?? "failed";
          results = event.actions.map((action) => ({
            action,
            outcome: "failed",
            code,
            error: error.message
          }));
        }
        const failed = results.some((result) => result.outcome !== "done");
        span?.setAttribute(
          "teleclaude.outcome",
          failed ? results.find((result) => result.outcome !== "done")?.code ?? "failed" : "done"
        );
        if (failed) {
          span?.setAttribute("error.type", "peer-action-failed");
          span?.fail("peer-action-failed");
        }
        span?.end();
        this.#deps.log(
          `account ${name}: the block and report for ${bot}: ${results.map((result) => `${result.action} ${result.outcome}${result.code === void 0 ? "" : ` (${result.code})`}`).join(", ")}`
        );
        await tell(results);
      }
      /** An account's link to a bot closed: the logins and backfills under way through it end. */
      linkClosed(account, bot) {
        for (const [login2, held] of this.#botLogins) {
          if (held.account === account && held.bot === bot) {
            this.#logins.cancel(login2);
          }
        }
        for (const held of this.#backfills.values()) {
          if (held.account === account && held.bot === bot) {
            held.abort.abort();
          }
        }
      }
      /** Ends an account's backfills, and waits for them to stop. */
      async #stopBackfills(account) {
        const running = [...this.#backfills.values()].filter((held) => held.account === account);
        for (const held of running) {
          held.abort.abort();
        }
        await Promise.all(running.map((held) => held.done));
      }
      /** Tells a bot something on an account's link; rejects when it isn't taken. */
      async #tellBot(account, bot, body) {
        const links = this.#deps.links;
        if (links === void 0) {
          throw new Error("the envoy links nowhere");
        }
        await links.request(account, bot, { ...body, sessionId: envoyLinkKey(account), account });
      }
      /**
       * The owner's backfill from a bot (docs/envoy.md#backfill): one at a time per account, on a
       * logged-in account whose bots include this one. Its steps go back on the link; it runs in a
       * server span, the child of the bot's, and each MTProto call's span is its child.
       */
      #backfill(name, bot, run2, chats, since, parent) {
        const refuse = /* @__PURE__ */ __name((error) => {
          this.#tellBot(name, bot, {
            type: "account-history",
            run: run2,
            step: { kind: "failed", error }
          }).catch(
            (failure2) => this.#deps.log(
              `account ${name}: a backfill's refusal couldn't be told to ${bot}: ${failure2.message}`
            )
          );
        }, "refuse");
        const account = this.#accounts.get(name);
        if (this.#stopped || account === void 0 || !account.config.bots.includes(bot)) {
          refuse(`there is no account ${name} for ${bot} in ${this.#deps.paths.file}`);
          return;
        }
        const client = account.client;
        const cache = account.cache;
        if (account.state.state !== "logged-in" || client === void 0 || cache === void 0) {
          refuse(`account ${name} isn't logged in (${account.state.state})`);
          return;
        }
        const other = [...this.#backfills.values()].find((held) => held.account === name);
        if (other !== void 0 || this.#backfills.has(run2)) {
          refuse(`a backfill of account ${name} is under way already (from ${other?.bot ?? bot})`);
          return;
        }
        const abort = new AbortController();
        const by = { kind: "bot", bot };
        const tracer = this.#deps.tracer;
        const span = tracer?.start("backfill", {
          kind: "server",
          parent: parent ?? null,
          attributes: {
            "teleclaude.envoy.request": "envoy-history",
            "teleclaude.envoy.account": name,
            "teleclaude.envoy.by": "bot",
            "teleclaude.bot": bot,
            "teleclaude.envoy.backfill.chats": chats.length
          }
        });
        let waited = 0;
        const work = /* @__PURE__ */ __name(() => runBackfill(
          {
            client,
            cache,
            tell: /* @__PURE__ */ __name((step) => this.#tellBot(name, bot, { type: "account-history", run: run2, step }), "tell"),
            audit: /* @__PURE__ */ __name((action) => this.#audit(name, {
              action: "messages.getHistory",
              chatId: action.chatId,
              count: action.count,
              ...action.range !== void 0 && { range: action.range },
              by,
              outcome: action.outcome
            }), "audit"),
            sleep: this.#deps.sleep ?? sleepFor,
            floodWait: /* @__PURE__ */ __name((seconds) => {
              waited += seconds;
              span?.setAttribute("teleclaude.telegram.flood_wait_s", waited);
            }, "floodWait"),
            signal: abort.signal,
            now: /* @__PURE__ */ __name(() => this.#now, "now")
          },
          chats,
          since
        ), "work");
        this.#deps.log(`account ${name}: a backfill of ${chats.length} chat(s) for ${bot}`);
        const done = (span === void 0 || tracer === void 0 ? work() : tracer.run(span, work)).then(
          (outcome) => {
            span?.setAttribute("teleclaude.outcome", "done");
            span?.setAttribute("teleclaude.envoy.backfill.cached", outcome.cached);
            span?.setAttribute("teleclaude.envoy.backfill.fetched", outcome.fetched);
            this.#deps.log(
              `account ${name}: the backfill for ${bot} is done (${outcome.fetched} fetched, ${outcome.cached} from the cache, ${outcome.failedChats} chat(s) failed)`
            );
          },
          (error) => {
            const code = telegramCode(error);
            const outcome = abort.signal.aborted ? "cancelled" : code ?? "failed";
            span?.setAttribute("teleclaude.outcome", outcome);
            span?.setAttribute("error.type", outcome);
            span?.fail(outcome);
            this.#deps.log(
              `account ${name}: the backfill for ${bot} ended: ${code ?? error.message}`
            );
            if (code !== void 0 && !abort.signal.aborted) {
              this.#failed(account, error);
            }
          }
        ).finally(() => {
          span?.end();
          this.#backfills.delete(run2);
        });
        this.#backfills.set(run2, { account: name, bot, abort, done });
      }
      /**
       * Downloads the file of a message a backfill fetched (the cache has it, of a kind
       * {@link ENVOY_MEDIA_KINDS} names: a note to transcribe, or a photo, document and so on for the
       * secretary role) for a bot, into the file the switchboard named; told back with
       * `account-media`, with the file's MIME type and name. Nothing else is downloaded.
       */
      async #downloadMedia(name, bot, event, parent) {
        const account = this.#accounts.get(name);
        const tracer = this.#deps.tracer;
        const span = tracer?.start("download media", {
          kind: "server",
          parent: parent ?? null,
          attributes: {
            "teleclaude.envoy.request": "envoy-media",
            "teleclaude.envoy.account": name,
            "teleclaude.bot": bot
          }
        });
        let outcome = "done";
        let error;
        let file = {};
        try {
          if (account === void 0 || !account.config.bots.includes(bot)) {
            throw new Error(`there is no account ${name} for ${bot}`);
          }
          const client = account.client;
          if (account.state.state !== "logged-in" || client === void 0) {
            throw new Error(`account ${name} isn't logged in (${account.state.state})`);
          }
          const kind = account.cache?.media(event.chatId, event.messageId);
          if (kind === void 0) {
            throw new Error(
              `message ${event.messageId} in chat ${event.chatId} is no message with a file a backfill fetched`
            );
          }
          span?.setAttribute("teleclaude.media.kind", kind);
          const work = /* @__PURE__ */ __name(() => client.downloadMedia(event.chatId, event.messageId, event.file), "work");
          file = await (span === void 0 || tracer === void 0 ? work() : tracer.run(span, work));
        } catch (failure2) {
          outcome = telegramCode(failure2) ?? "failed";
          error = telegramCode(failure2) ?? failure2.message;
          span?.setAttribute("error.type", outcome);
          span?.fail(outcome);
        }
        span?.setAttribute("teleclaude.outcome", outcome);
        span?.end();
        await this.#audit(name, {
          action: "upload.getFile",
          chatId: event.chatId,
          messageIds: [event.messageId],
          by: { kind: "bot", bot },
          outcome
        });
        await this.#tellBot(name, bot, {
          type: "account-media",
          request: event.request,
          ok: error === void 0,
          ...error !== void 0 && { error },
          ...error === void 0 && file.mime !== void 0 && { mime: file.mime },
          ...error === void 0 && file.fileName !== void 0 && { fileName: file.fileName }
        }).catch(
          (failure2) => this.#deps.log(
            `account ${name}: a download's end couldn't be told to ${bot}: ${failure2.message}`
          )
        );
      }
      /**
       * A login the owner started from a bot: its steps go back on the link as `account-login`
       * requests, to its end; a step that can't be told (the link went) ends it.
       */
      async #botLogin(name, bot, login2, method, parent) {
        const tell = /* @__PURE__ */ __name((step) => this.#deps.links?.request(name, bot, {
          type: "account-login",
          sessionId: envoyLinkKey(name),
          account: name,
          login: login2,
          step
        }) ?? Promise.reject(new Error("the envoy links nowhere")), "tell");
        const failed = /* @__PURE__ */ __name((error) => {
          void tell({ kind: "failed", error }).catch(() => void 0);
        }, "failed");
        if (this.#stopped) {
          failed("the envoy is stopping");
          return;
        }
        await this.sync();
        const account = this.#accounts.get(name);
        if (account === void 0 || !account.config.bots.includes(bot)) {
          failed(`there is no account ${name} for ${bot} in ${this.#deps.paths.file}`);
          return;
        }
        if (account.state.state === "logged-in") {
          failed(`account ${name} is logged in already`);
          return;
        }
        try {
          this.#logins.start(
            login2,
            name,
            (channel) => this.#run(
              account,
              () => this.#login(account, method, channel, parent, { kind: "bot", bot })
            ).then((step) => this.#identify(account, step, { kind: "bot", bot }, parent))
          );
        } catch (error) {
          failed(error.message);
          return;
        }
        this.#botLogins.set(login2, { account: name, bot });
        try {
          for (; ; ) {
            const step = await this.#logins.next(login2);
            try {
              if (step.kind === "done" && step.account !== void 0 && step.account !== name) {
                await this.#deps.links?.settled(step.account, bot);
                await this.#deps.links?.request(step.account, bot, {
                  type: "account-login",
                  sessionId: envoyLinkKey(step.account),
                  account: step.account,
                  login: login2,
                  step
                });
                return;
              }
              await tell(step);
            } catch (error) {
              this.#deps.log(
                `account ${name}: a login step couldn't be told to ${bot} (${error.message}); the login ends`
              );
              this.#logins.cancel(login2);
              return;
            }
            if (step.kind === "done" || step.kind === "failed") {
              return;
            }
          }
        } catch (error) {
          failed(error.message);
        } finally {
          this.#botLogins.delete(login2);
        }
      }
      /**
       * After a login (docs/design/user-login.md#one-account-per-telegram-user): one account per
       * Telegram user, named by its username. A login as a user another logged-in account holds
       * merges into that one; else the account takes its user's username, lowercased, unless it has
       * none or the name is taken. In turn with the syncs, then the account's own work; a failure
       * leaves the login as it was (logged).
       */
      #identify(account, step, by, parent) {
        if (step.kind !== "done") {
          return Promise.resolve(step);
        }
        const next = this.#sync.then(
          () => this.#run(account, () => this.#identifyNow(account, step, by, parent))
        );
        this.#sync = next.then(
          () => void 0,
          () => void 0
        );
        return next.catch((error) => {
          this.#deps.log(
            `account ${account.config.name}: after the login: ${error.message}`
          );
          return step;
        });
      }
      async #identifyNow(account, step, by, parent) {
        const name = account.config.name;
        if (this.#stopped || this.#accounts.get(name) !== account || account.state.state !== "logged-in" || account.userId !== step.userId) {
          return step;
        }
        const other = [...this.#accounts.values()].find(
          (each) => each !== account && each.userId === step.userId && (each.state.state === "logged-in" || each.state.state === "flood-wait")
        );
        if (other !== void 0) {
          const into = other.config.name;
          await this.#traced(
            "account merge",
            name,
            into,
            by,
            parent,
            () => this.#merge(account, other, by)
          );
          return { ...step, account: into, merged: true };
        }
        const to = accountNameOf(account.username);
        if (to === void 0) {
          this.#deps.log(`account ${name}: its Telegram user has no username; it keeps its name`);
          return { ...step, kept: "no-username" };
        }
        if (to === name) {
          return step;
        }
        if (await this.#taken(to)) {
          this.#deps.log(`account ${name}: ${to} is taken by another account; it keeps its name`);
          return { ...step, kept: "taken" };
        }
        await this.#traced("account rename", name, to, by, parent, () => this.#rename(account, to, by));
        return { ...step, account: to };
      }
      /** A rename's or a merge's span: the names (never a user id), who asked, how it ended. */
      async #traced(spanName, from, to, by, parent, work) {
        const tracer = this.#deps.tracer;
        if (tracer === void 0 || !tracer.enabled) {
          await work();
          return;
        }
        await tracer.withSpan(
          spanName,
          {
            kind: "internal",
            ...parent !== void 0 && { parent },
            attributes: {
              "teleclaude.envoy.account": from,
              "teleclaude.envoy.account.to": to,
              "teleclaude.envoy.by": by.kind,
              ...by.kind === "bot" && { "teleclaude.bot": by.bot }
            }
          },
          async (span) => {
            try {
              await work();
              span.setAttribute("teleclaude.outcome", "done");
            } catch (error) {
              span.setAttributes({ "teleclaude.outcome": "failed", "error.type": "failed" });
              span.fail("failed");
              throw error;
            }
          }
        );
      }
      /** Whether an account name is taken: by an account, `envoy.yaml`, or a folder left there. */
      async #taken(name) {
        if (this.#accounts.has(name)) {
          return true;
        }
        const file = await this.#readFile();
        return file.accounts.has(name) || await this.#deps.files.facts(accountFiles(this.#deps.paths, name).dir) !== void 0;
      }
      /**
       * Renames a logged-in account: journaled first, then its client stopped, its folder and its key
       * in `envoy.yaml` renamed, the rename audited, the switchboards its links are up to told (on the
       * old links), its client started again under the new name, whose new links tell the bots not
       * told yet before they register. An envoy stopped midway finishes it from the journal.
       */
      async #rename(account, to, by) {
        const from = account.config.name;
        const record = { from, to, merged: false, bots: [...account.config.bots] };
        await this.#journalEdit((records) => [...records.filter((each) => each.from !== from), record]);
        await this.#stopBackfills(from);
        await account.client?.close().catch(() => void 0);
        delete account.client;
        delete account.cache;
        await this.#finishFiles(record);
        await this.#audit(to, { action: "rename", from, to, by, outcome: "done" });
        await this.#deps.links?.renamed(from, to, false);
        this.#deps.links?.set(from, [], void 0, { state: "logged-out" });
        this.#accounts.delete(from);
        account.config = { ...account.config, name: to };
        this.#accounts.set(to, account);
        await this.#journalEdit((records) => records);
        await this.#start(account);
        this.#deps.log(`account ${from}: renamed to ${to}, after its Telegram username`);
      }
      /**
       * Merges a fresh login's account into the account its Telegram user has already: journaled
       * first, then the new session logged out, `envoy.yaml` edited (the account gone, its bots added
       * to the other's), its folder removed, the merge audited in the other's log, and the switchboards
       * told; the other account's links then reach its new bots.
       */
      async #merge(account, into, by) {
        const from = account.config.name;
        const to = into.config.name;
        const record = { from, to, merged: true, bots: [...account.config.bots] };
        await this.#journalEdit((records) => [...records.filter((each) => each.from !== from), record]);
        await this.#stopBackfills(from);
        let outcome = "done";
        try {
          await account.client?.logOut();
        } catch (error) {
          outcome = telegramCode(error) ?? "failed";
        }
        await account.client?.close().catch(() => void 0);
        delete account.client;
        delete account.cache;
        await this.#finishFiles(record);
        await this.#audit(to, { action: "merge", from, to, by, outcome });
        await this.#deps.links?.renamed(from, to, true);
        this.#deps.links?.set(from, [], void 0, { state: "logged-out" });
        this.#accounts.delete(from);
        const merged = (await this.#readFile()).accounts.get(to);
        if (merged !== void 0) {
          into.config = merged;
        }
        await this.#journalEdit((records) => records);
        this.#deps.links?.set(to, into.config.bots, linkedUser(into), into.state);
        this.#deps.log(
          `account ${from}: logged in as the Telegram user of ${to}; merged into it (its session logged out: ${outcome})`
        );
      }
      /**
       * A rename's or merge's steps on the files, each done only when it isn't yet (so it finishes
       * one an envoy stopped in the middle of): the folder renamed (or a merged account's removed),
       * the key in `envoy.yaml` renamed (or merged).
       */
      async #finishFiles(record) {
        const from = accountFiles(this.#deps.paths, record.from);
        const to = accountFiles(this.#deps.paths, record.to);
        const fromThere = await this.#deps.files.facts(from.dir) !== void 0;
        if (record.merged) {
          await this.#editFile(
            (text3, file) => parseEnvoyFile(text3, file).accounts.has(record.to) ? mergeAccountInEnvoyFile(text3, file, record.from, record.to) : text3
          );
          if (fromThere) {
            if (await this.#deps.files.facts(from.database) !== void 0 && !this.#accounts.has(record.from)) {
              this.#deps.log(
                `account ${record.from}: its folder goes with a session that may still be logged in: end it in Telegram (Settings, Devices)`
              );
            }
            await this.#deps.files.removeTree(from.dir);
          }
          return;
        }
        if (fromThere && await this.#deps.files.facts(to.dir) === void 0) {
          await this.#deps.files.rename(from.dir, to.dir);
        }
        await this.#editFile((text3, file) => {
          const accounts = parseEnvoyFile(text3, file).accounts;
          return accounts.has(record.from) && !accounts.has(record.to) ? renameAccountInEnvoyFile(text3, file, record.from, record.to) : text3;
        });
      }
      /** `envoy.yaml` edited, after checking that only its user can change it; written when changed. */
      async #editFile(edit) {
        const { file } = this.#deps.paths;
        const facts = await this.#deps.files.facts(file);
        if (facts === void 0) {
          return;
        }
        const loose = this.#loose(facts, "file", 18);
        if (loose !== void 0) {
          throw new EnvoyError(`${file} ${loose} (chmod 600 ${file})`);
        }
        const text3 = await this.#deps.files.read(file) ?? "";
        const edited = edit(text3, file);
        if (edited !== text3) {
          await this.#deps.files.write(file, edited);
        }
      }
      /** Edits the rename journal, one edit at a time; the links get the renames pending. */
      #journalEdit(edit) {
        const next = this.#journal.then(async () => {
          const file = renamesFile(this.#deps.paths);
          const text3 = await this.#deps.files.read(file);
          const before = text3 === void 0 ? [] : parseRenames(text3);
          const records = await edit(before);
          if (records.length === 0) {
            if (text3 !== void 0) {
              await this.#deps.files.remove(file);
            }
          } else if (formatRenames(records) !== text3) {
            await this.#deps.files.mkdir(this.#deps.paths.dir);
            await this.#deps.files.write(file, formatRenames(records));
          }
          this.#pendingToLinks(records);
          return records;
        });
        this.#journal = next.catch(() => void 0);
        return next;
      }
      /** Each account's renames not told to every bot yet, handed to its links. */
      #pendingToLinks(records) {
        const links = this.#deps.links;
        if (links === void 0) {
          return;
        }
        const pending = /* @__PURE__ */ new Map();
        for (const record of records) {
          const list3 = pending.get(record.to) ?? [];
          list3.push({ from: record.from, merged: record.merged, bots: record.bots });
          pending.set(record.to, list3);
        }
        for (const account of this.#renaming) {
          if (!pending.has(account)) {
            links.renaming(account, []);
          }
        }
        for (const [account, list3] of pending) {
          links.renaming(account, list3);
        }
        this.#renaming = new Set(pending.keys());
      }
      /** A bot's switchboard took an account's rename: the journal drops that bot from it. */
      renameTold(account, from, bot) {
        void this.#journalEdit(
          (records) => records.map(
            (record) => record.to === account && record.from === from ? { ...record, bots: record.bots.filter((each) => each !== bot) } : record
          ).filter((record) => record.bots.length > 0)
        ).catch((error) => this.#deps.log(`the rename journal: ${error.message}`));
      }
      /**
       * The owner's removal of an account that isn't logged in (a login never finished) from a bot's
       * `/envoy`: the switchboards its links are up to told (each stops naming it), then its folder
       * removed, then its entry in `envoy.yaml` (a crash between leaves an entry without a folder: as
       * one never logged in). Refused while it is logged in or a login of it is under way.
       */
      async removeAccount(name, bot) {
        if (this.#stopped) {
          throw new EnvoyError("the envoy is stopping");
        }
        const work = this.#sync.then(async () => {
          const file = await this.#readFile();
          if (!file.accounts.has(name)) {
            throw new EnvoyError(`there is no account ${name} in ${this.#deps.paths.file}`);
          }
          const held = this.#accounts.get(name);
          if (held?.state.state === "logged-in" || held?.state.state === "flood-wait") {
            throw new EnvoyError(`account ${name} is logged in: log it out first`);
          }
          if (this.#logins.busy(name)) {
            throw new EnvoyError(`a login of account ${name} is under way`);
          }
          const remove = /* @__PURE__ */ __name(async () => {
            await this.#stopBackfills(name);
            await this.#deps.links?.removed(name);
            await held?.client?.close().catch(() => void 0);
            await this.#deps.files.removeTree(accountFiles(this.#deps.paths, name).dir);
            await this.#editFile((text3, path10) => removeAccountFromEnvoyFile(text3, path10, name));
            this.#deps.links?.set(name, [], void 0, { state: "logged-out" });
            this.#accounts.delete(name);
          }, "remove");
          await (held === void 0 ? remove() : this.#run(held, remove));
          this.#deps.log(`account ${name}: removed from ${bot}'s /envoy`);
        });
        this.#sync = work.then(
          () => void 0,
          () => void 0
        );
        await work;
      }
      /** The envoy stops: logins end, links close, clients close. */
      async stop() {
        this.#stopped = true;
        this.#logins.cancelAll();
        for (const held of this.#backfills.values()) {
          held.abort.abort();
        }
        await Promise.all([...this.#backfills.values()].map((held) => held.done));
        this.#deps.links?.close();
        for (const account of this.#accounts.values()) {
          await account.busy;
          await account.client?.close().catch(() => void 0);
        }
      }
      /**
       * Answers one request; never throws: a failure is an `ok: false` reply. Each in a server span
       * named by its type, the child of the caller's span when the request carries its trace context:
       * the account it names, how it ended (a refusal as an error of kind `refused`, never its words).
       */
      async handle(request) {
        const tracer = this.#deps.tracer;
        if (tracer === void 0 || !tracer.enabled) {
          return this.#handle(request, void 0);
        }
        return tracer.withSpan(
          request.type,
          {
            kind: "server",
            parent: parseTraceContext(request.traceparent, request.tracestate) ?? null,
            attributes: {
              "teleclaude.envoy.request": request.type,
              "teleclaude.envoy.account": "account" in request ? request.account : void 0,
              "teleclaude.envoy.login.method": request.type === "login-start" ? request.method : void 0
            }
          },
          async (span) => {
            const reply = await this.#handle(request, span);
            if (!reply.ok) {
              span.setAttributes({ "teleclaude.outcome": "refused", "error.type": "refused" });
              span.fail("refused");
            } else {
              span.setAttribute("teleclaude.outcome", "ok");
            }
            return reply;
          }
        );
      }
      async #handle(request, span) {
        const { id } = request;
        try {
          switch (request.type) {
            case "version":
              return { id, ok: true, type: "version", version: this.#deps.version };
            case "status":
              await this.sync();
              this.#deps.links?.retry();
              return { ...this.status(), id };
            case "stop":
              return { id, ok: true, type: "stop" };
            case "login-start": {
              await this.sync();
              const account = this.#accounts.get(request.account);
              if (account === void 0) {
                return {
                  id,
                  ok: false,
                  error: `there is no account ${request.account} in ${this.#deps.paths.file}`
                };
              }
              if (account.state.state === "logged-in") {
                return {
                  id,
                  ok: false,
                  error: `account ${request.account} is logged in already (teleclaude envoy logout ${request.account} first)`
                };
              }
              this.#logins.start(
                request.login,
                request.account,
                (channel) => this.#run(
                  account,
                  () => this.#login(account, request.method, channel, span, { kind: "host" })
                ).then((step2) => this.#identify(account, step2, { kind: "host" }, span))
              );
              const step = await this.#logins.next(request.login);
              return { id, ok: true, type: "login-step", login: request.login, step };
            }
            case "login-next": {
              const step = await this.#logins.next(request.login);
              return { id, ok: true, type: "login-step", login: request.login, step };
            }
            case "login-answer":
              this.#logins.answer(request.login, request.answer);
              return { id, ok: true, type: "login-answered", login: request.login };
            case "login-cancel":
              this.#logins.cancel(request.login);
              return { id, ok: true, type: "login-cancelled", login: request.login };
            case "logout": {
              await this.sync();
              const account = this.#accounts.get(request.account);
              if (account === void 0) {
                return {
                  id,
                  ok: false,
                  error: `there is no account ${request.account} in ${this.#deps.paths.file}`
                };
              }
              await this.#run(account, () => this.#logout(account, { kind: "host" }));
              return { id, ok: true, type: "logged-out", account: request.account };
            }
            case "account-add": {
              const added = await this.addAccount(request.account, request.bot, request.apiId);
              span?.setAttributes({
                "teleclaude.bot": request.bot,
                "teleclaude.envoy.created": added.created,
                "teleclaude.envoy.link": added.link.state
              });
              return {
                id,
                ok: true,
                type: "account-added",
                account: request.account,
                created: added.created,
                link: added.link
              };
            }
            case "account-remove":
              span?.setAttribute("teleclaude.bot", request.bot);
              await this.removeAccount(request.account, request.bot);
              return { id, ok: true, type: "account-removed", account: request.account };
          }
        } catch (error) {
          return { id, ok: false, error: error.message };
        }
      }
    };
    __name(serveEnvoy, "serveEnvoy");
    __name(envoyServer, "envoyServer");
    __name(linkedUser, "linkedUser");
  }
});

// src/envoy/links.ts
var Links;
var init_links = __esm({
  "src/envoy/links.ts"() {
    "use strict";
    init_client();
    init_envoy();
    Links = class {
      static {
        __name(this, "Links");
      }
      #deps;
      #accounts = /* @__PURE__ */ new Map();
      /** The renames each account's new links tell first (docs/design/user-login.md). */
      #renames = /* @__PURE__ */ new Map();
      constructor(deps) {
        this.#deps = deps;
      }
      /**
       * Links an account to these bots (logged in as `userId`, or not logged in, in `state`): links
       * to bots no longer listed close, new ones are made; a change of the user registers again on
       * each link. No bots (the account is gone): every link closes.
       */
      set(account, bots, userId, state) {
        const held = this.#accounts.get(account);
        if (bots.length === 0) {
          if (held !== void 0) {
            for (const link of held.links.values()) {
              link.connection?.close();
            }
            this.#accounts.delete(account);
          }
          return;
        }
        const entry = held ?? {
          ...userId !== void 0 && { userId },
          state,
          links: /* @__PURE__ */ new Map()
        };
        entry.state = state;
        this.#accounts.set(account, entry);
        const changed = held !== void 0 && held.userId !== userId;
        if (changed) {
          if (userId === void 0) {
            delete entry.userId;
          } else {
            entry.userId = userId;
          }
        }
        for (const [bot, link] of entry.links) {
          if (!bots.includes(bot)) {
            link.connection?.close();
            entry.links.delete(bot);
          } else if (changed) {
            if (link.connection !== void 0) {
              void this.#register(account, entry, link, link.connection);
            } else {
              void this.#open(account, entry, link);
            }
          }
        }
        for (const bot of bots) {
          if (!entry.links.has(bot)) {
            const link = { bot, info: { bot, state: "waiting" } };
            entry.links.set(bot, link);
            void this.#open(account, entry, link);
          }
        }
      }
      /**
       * The renames an account's links tell before registering, to the bots each lists (the envoy's
       * journal, until every bot took it); none: nothing to tell.
       */
      renaming(account, renames) {
        if (renames.length === 0) {
          this.#renames.delete(account);
        } else {
          this.#renames.set(account, [...renames]);
        }
      }
      /**
       * Tells the switchboards an account's links are up to that it is renamed (or merged into `to`):
       * on `from`'s links, while they are up. The bots that took it.
       */
      async renamed(from, to, merged) {
        const told = [];
        for (const link of this.#accounts.get(from)?.links.values() ?? []) {
          if (link.connection !== void 0 && await this.#tellRename(link, link.connection, from, to, merged, from)) {
            told.push(link.bot);
          }
        }
        return told;
      }
      /** Tells the switchboards an account's links are up to that it is removed (best effort). */
      async removed(account) {
        for (const link of this.#accounts.get(account)?.links.values() ?? []) {
          await link.connection?.request({ type: "account-removed", sessionId: envoyLinkKey(account), account }).catch(
            (error) => this.#deps.log(
              `account ${account}: telling ${link.bot} of its removal failed: ${error.message}`
            )
          );
        }
      }
      /** One `account-renamed` on a connection, on the link of `on`; whether it was taken. */
      async #tellRename(link, connection, from, to, merged, on) {
        try {
          await connection.request({
            type: "account-renamed",
            sessionId: envoyLinkKey(on),
            account: to,
            from,
            ...merged && { merged: true }
          });
        } catch (error) {
          this.#deps.log(
            `account ${to}: telling ${link.bot} of the rename from ${from} failed: ${error.message}`
          );
          return false;
        }
        this.#deps.log(`account ${to}: ${link.bot} took the rename from ${from}`);
        this.#deps.onRenamed?.(to, from, link.bot);
        return true;
      }
      /** The account's state changed: told on each of its links. */
      state(account, state) {
        const entry = this.#accounts.get(account);
        if (entry === void 0) {
          return;
        }
        entry.state = state;
        void (async () => {
          for (const link of entry.links.values()) {
            if (link.connection !== void 0) {
              await this.#tell(account, entry, link);
            }
          }
        })();
      }
      /** The account's links, as the status tells them. */
      info(account) {
        return [...this.#accounts.get(account)?.links.values() ?? []].map((link) => link.info);
      }
      /**
       * An account's link to a bot once the connect under way, if any, has ended: linked, refused
       * (with the switchboard's reason), or waiting (no switchboard listens). Undefined when the
       * account doesn't link to that bot.
       */
      async settled(account, bot) {
        const link = this.#accounts.get(account)?.links.get(bot);
        if (link === void 0) {
          return void 0;
        }
        await link.connecting;
        return link.info;
      }
      /** Sends a request on an account's link to a bot; rejects when that link isn't up. */
      request(account, bot, body) {
        const connection = this.#accounts.get(account)?.links.get(bot)?.connection;
        if (connection === void 0) {
          return Promise.reject(new Error(`account ${account} isn't linked to ${bot}`));
        }
        return connection.request(body);
      }
      /** Tries again the links that aren't up (a bot's socket changed, or the status asks). */
      retry(bot) {
        for (const [account, entry] of this.#accounts) {
          for (const link of entry.links.values()) {
            if ((bot === void 0 || link.bot === bot) && link.connection === void 0) {
              void this.#open(account, entry, link);
            }
          }
        }
      }
      close() {
        for (const entry of this.#accounts.values()) {
          for (const link of entry.links.values()) {
            link.connection?.close();
          }
        }
        this.#accounts.clear();
      }
      #open(account, entry, link) {
        link.connecting ??= this.#connect(account, entry, link).finally(() => {
          delete link.connecting;
        });
        return link.connecting;
      }
      async #connect(account, entry, link) {
        const deps = this.#deps;
        let connection;
        try {
          connection = await deps.connect(link.bot);
        } catch (error) {
          link.info = { bot: link.bot, state: "waiting", reason: error.message };
          return;
        }
        if (this.#accounts.get(account) !== entry || entry.links.get(link.bot) !== link) {
          connection.close();
          return;
        }
        connection.onEvent((event, trace) => {
          if (link.connection === connection) {
            deps.onEvent?.(account, link.bot, event, trace);
          }
        });
        for (const rename3 of this.#renames.get(account) ?? []) {
          if (rename3.bots.includes(link.bot)) {
            await this.#tellRename(link, connection, rename3.from, account, rename3.merged, account);
          }
        }
        if (!await this.#register(account, entry, link, connection)) {
          return;
        }
        deps.log(`account ${account}: linked to ${link.bot}`);
        connection.onClose(() => {
          if (link.connection === connection) {
            delete link.connection;
            link.info = { bot: link.bot, state: "waiting", reason: "its switchboard closed the link" };
            deps.log(`account ${account}: the link to ${link.bot} closed`);
            deps.onClose?.(account, link.bot);
          }
        });
        await this.#tell(account, entry, link);
      }
      /**
       * Registers as the account's envoy on a connection (again, after a login or logout); a refusal
       * closes it and is kept as the link's reason. Whether it was taken.
       */
      async #register(account, entry, link, connection) {
        const deps = this.#deps;
        try {
          await connection.request({
            type: "envoy",
            sessionId: envoyLinkKey(account),
            account,
            ...entry.userId !== void 0 && { userId: entry.userId },
            version: deps.version
          });
        } catch (error) {
          if (link.connection === connection) {
            delete link.connection;
          }
          connection.close();
          const reason = error instanceof SwitchboardError ? `${error.code}: ${error.message}` : error.message;
          link.info = { bot: link.bot, state: "refused", reason };
          deps.log(`account ${account}: ${link.bot}'s switchboard refused the link (${reason})`);
          return false;
        }
        link.connection = connection;
        link.info = { bot: link.bot, state: "linked" };
        return true;
      }
      async #tell(account, entry, link) {
        const connection = link.connection;
        if (connection === void 0) {
          return;
        }
        const state = entry.state;
        const announce = entry.announced !== state.state;
        if (announce) {
          entry.announced = state.state;
        }
        try {
          await connection.request({
            type: "account-state",
            sessionId: envoyLinkKey(account),
            account,
            state: state.state,
            ...state.until !== void 0 && { until: state.until },
            ...!announce && { toldElsewhere: true }
          });
        } catch (error) {
          if (announce && entry.announced === state.state) {
            delete entry.announced;
          }
          this.#deps.log(
            `account ${account}: telling ${link.bot} its state failed: ${error.message}`
          );
        }
      }
    };
  }
});

// src/envoy/mtcute.ts
import { open as open4, rm as rm3 } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
function errorCodeName(message) {
  return message.replace(/_\d+$/, "").replace(/[^A-Z0-9_]/g, "").slice(0, 64) || "UNKNOWN";
}
function floodWaitSeconds(message) {
  const match = /^(?:FLOOD_WAIT|FLOOD_PREMIUM_WAIT|FLOOD_TEST_PHONE_WAIT|SLOWMODE_WAIT)_(\d+)$/.exec(message);
  return match === null ? void 0 : Number(match[1]);
}
function rpcText(error) {
  if (typeof error !== "object" || error === null) {
    return void 0;
  }
  const fields = error;
  const { code, text: text3 } = fields;
  if (typeof code !== "number" || typeof text3 !== "string") {
    return void 0;
  }
  if (!text3.includes("%d")) {
    return text3;
  }
  const number = NUMBER_FIELDS.map((field) => fields[field]).find(
    (value) => typeof value === "number" && Number.isSafeInteger(value)
  );
  return text3.replaceAll("%d", number === void 0 ? "X" : String(number));
}
function mapped(error) {
  const text3 = rpcText(error);
  return text3 === void 0 ? error : new TelegramCallError(text3);
}
function isRpcErrorResult(value) {
  return typeof value === "object" && value !== null && value._ === "mt_rpc_error" && typeof value.errorMessage === "string";
}
function userOf(peer) {
  const name = peer.displayName;
  const username = peer.username;
  return {
    ...name !== "" && { name },
    ...username !== null && { username },
    ...peer.type === "user" && { bot: peer.isBot }
  };
}
function userOfMe(user) {
  return { id: user.id, ...user.username !== null && { username: user.username } };
}
function kindOfMedia(media) {
  if (media === null || media.type === "webpage") {
    return "text";
  }
  switch (media.type) {
    case "video":
      return media.isRound === true ? "video_note" : media.isAnimation === true ? "animation" : "video";
    case "live_location":
      return "location";
    case "todo":
      return "checklist";
    case "photo":
    case "voice":
    case "audio":
    case "document":
    case "sticker":
    case "location":
    case "venue":
    case "contact":
    case "poll":
    case "dice":
    case "story":
      return media.type;
    default:
      return "other";
  }
}
function historyMessageOf(chatId2, message) {
  const media = message.media;
  const kind = kindOfMedia(media);
  const chat = userOf(message.chat);
  const sender = message.sender;
  const edited = message.editDate;
  let note2;
  if (media !== null && (kind === "voice" || kind === "video_note")) {
    const file = media;
    note2 = {
      kind,
      ...typeof file.duration === "number" && { duration: Math.round(file.duration) },
      ...typeof file.fileSize === "number" && { size: file.fileSize },
      ...typeof file.mimeType === "string" && file.mimeType !== "" && { mime: file.mimeType }
    };
  }
  return {
    chatId: chatId2,
    messageId: message.id,
    at: message.date.getTime(),
    outgoing: message.isOutgoing,
    ...chat.name !== void 0 && { chatName: chat.name },
    ...chat.username !== void 0 && { chatUsername: chat.username },
    ...chat.bot !== void 0 && { chatBot: chat.bot },
    from: { id: sender.id, ...userOf(sender) },
    kind,
    text: message.text,
    ...edited !== null && { editedAt: edited.getTime() },
    ...note2 !== void 0 && { note: note2 }
  };
}
function mtcuteLibrary(mtcute) {
  return { open: /* @__PURE__ */ __name((options) => new MtcuteClient(mtcute, options), "open") };
}
var NUMBER_FIELDS, MtcuteClient;
var init_mtcute = __esm({
  "src/envoy/mtcute.ts"() {
    "use strict";
    init_telegram();
    __name(errorCodeName, "errorCodeName");
    __name(floodWaitSeconds, "floodWaitSeconds");
    NUMBER_FIELDS = ["seconds", "newDc", "dc", "codeLength", "duration"];
    __name(rpcText, "rpcText");
    __name(mapped, "mapped");
    __name(isRpcErrorResult, "isRpcErrorResult");
    __name(userOf, "userOf");
    __name(userOfMe, "userOfMe");
    __name(kindOfMedia, "kindOfMedia");
    __name(historyMessageOf, "historyMessageOf");
    MtcuteClient = class {
      static {
        __name(this, "MtcuteClient");
      }
      #tg;
      #storage;
      #connected;
      constructor(mtcute, options) {
        const records = /* @__PURE__ */ new WeakMap();
        const trace = /* @__PURE__ */ __name(async (ctx, next) => {
          const record = options.calls(ctx.request._);
          records.set(ctx, record);
          try {
            const result = await next(ctx);
            if (isRpcErrorResult(result)) {
              const seconds = floodWaitSeconds(result.errorMessage);
              if (seconds !== void 0) {
                record.floodWait(seconds);
              }
              record.end(errorCodeName(result.errorMessage));
            } else {
              record.end("ok");
            }
            return result;
          } catch (error) {
            record.end(error.name ?? "Error");
            throw error;
          }
        }, "trace");
        this.#storage = new mtcute.SqliteStorage(options.database);
        this.#tg = new mtcute.TelegramClient({
          apiId: options.apiId,
          apiHash: options.apiHash.reveal(),
          storage: this.#storage,
          // The live feed of the account's updates is deferred (docs/design/user-login.md#decided).
          disableUpdates: true,
          network: {
            middlewares: [
              trace,
              ...mtcute.networkMiddlewares.basic({
                floodWaiter: {
                  // The wait goes on the call's span (and not to the console).
                  onBeforeWait: /* @__PURE__ */ __name((ctx, seconds) => records.get(ctx)?.floodWait(seconds), "onBeforeWait")
                }
              })
            ]
          }
        });
      }
      #connect() {
        this.#connected ??= this.#tg.connect().catch((error) => {
          this.#connected = void 0;
          throw mapped(error);
        });
        return this.#connected;
      }
      async me() {
        await this.#connect();
        try {
          const user = await this.#tg.getMe();
          return userOfMe(user);
        } catch (error) {
          throw mapped(error);
        }
      }
      async #password(prompts, retry) {
        const hint = await this.#tg.getPasswordHint().catch(() => null);
        const answer = await prompts.ask("password", hint ?? void 0, retry);
        return answer.reveal();
      }
      async loginQr(prompts) {
        await this.#connect();
        let retry = false;
        try {
          const user = await this.#tg.signInQr({
            onUrlUpdated: /* @__PURE__ */ __name((url, expires) => prompts.qr(url, expires.getTime()), "onUrlUpdated"),
            password: /* @__PURE__ */ __name(() => this.#password(prompts, retry), "password"),
            invalidPasswordCallback: /* @__PURE__ */ __name(() => {
              retry = true;
            }, "invalidPasswordCallback"),
            abortSignal: prompts.signal
          });
          return userOfMe(user);
        } catch (error) {
          throw mapped(error);
        }
      }
      async loginPhone(prompts) {
        await this.#connect();
        const signal = prompts.signal;
        const phone = (await prompts.ask("phone")).reveal();
        const sent = await this.#tg.sendCode({ phone, abortSignal: signal }).catch((error) => {
          throw mapped(error);
        });
        if (!("phoneCodeHash" in sent)) {
          return userOfMe(sent);
        }
        let retry = false;
        for (; ; ) {
          const code = (await prompts.ask("code", sent.type, retry)).reveal();
          try {
            const user = await this.#tg.signIn({
              phone,
              phoneCodeHash: sent.phoneCodeHash,
              phoneCode: code,
              abortSignal: signal
            });
            return userOfMe(user);
          } catch (error) {
            const text3 = rpcText(error);
            if (text3 === "PHONE_CODE_INVALID") {
              retry = true;
              continue;
            }
            if (text3 === "SESSION_PASSWORD_NEEDED") {
              break;
            }
            throw mapped(error);
          }
        }
        retry = false;
        for (; ; ) {
          const password = await this.#password(prompts, retry);
          try {
            const user = await this.#tg.checkPassword({ password, abortSignal: signal });
            return userOfMe(user);
          } catch (error) {
            if (rpcText(error) === "PASSWORD_HASH_INVALID") {
              retry = true;
              continue;
            }
            throw mapped(error);
          }
        }
      }
      async logOut() {
        await this.#connect();
        try {
          await this.#tg.logOut();
        } catch (error) {
          throw mapped(error);
        }
      }
      /**
       * The chat's peer from the library's own session storage, with no call to Telegram: what the
       * account met before (a chat, a message, a contact the library stored). A peer it doesn't have
       * fails the chat ({@link UnknownPeerError}); nothing is fetched to learn it (no chat list, no
       * `users.getUsers`, no username lookup). A block and report's one targeted lookup is a call of
       * its own ({@link resolveByMessage}, {@link resolveUsername}), made before this.
       */
      async #peer(chatId2) {
        let peer;
        try {
          peer = await this.#tg.storage.peers.getById(chatId2);
        } catch (error) {
          throw mapped(error);
        }
        if (peer === null) {
          throw new UnknownPeerError(chatId2);
        }
        return peer;
      }
      async history(chatId2, query) {
        await this.#connect();
        const peer = await this.#peer(chatId2);
        try {
          const page = await this.#tg.getHistory(peer, {
            limit: query.limit,
            ...query.beforeId !== void 0 && { offset: { id: query.beforeId, date: 0 } },
            ...query.afterId !== void 0 && { minId: query.afterId }
          });
          const oldest = page.at(-1);
          return {
            messages: page.filter((message) => message.action === null).map((message) => historyMessageOf(chatId2, message)),
            ...oldest !== void 0 && { oldestId: oldest.id, oldestAt: oldest.date.getTime() },
            more: page.length > 0 && page.next !== void 0
          };
        } catch (error) {
          throw mapped(error);
        }
      }
      async downloadMedia(chatId2, messageId, file) {
        await this.#connect();
        const peer = await this.#peer(chatId2);
        let media;
        try {
          const [message] = await this.#tg.getMessages(peer, [messageId]);
          media = message?.media ?? null;
        } catch (error) {
          throw mapped(error);
        }
        if (media === null || !(media.type === "photo" || media.type === "document" || media.type === "video" || media.type === "audio" || media.type === "voice" || media.type === "sticker")) {
          throw new Error(`message ${messageId} in chat ${chatId2} has no file to download`);
        }
        const described = media;
        const mime = media.type === "photo" ? "image/jpeg" : typeof described.mimeType === "string" && described.mimeType !== "" ? described.mimeType : void 0;
        const fileName = typeof described.fileName === "string" && described.fileName !== "" ? described.fileName : void 0;
        const out2 = await open4(file, "wx", 384);
        try {
          await pipeline(this.#tg.downloadAsNodeStream(media), out2.createWriteStream());
        } catch (error) {
          await rm3(file, { force: true });
          throw mapped(error);
        } finally {
          await out2.close().catch(() => void 0);
        }
        return {
          ...mime !== void 0 && { mime },
          ...fileName !== void 0 && { fileName }
        };
      }
      /** A user's peer from the library's storage only (see {@link #peer}); another kind is refused. */
      async #userPeer(userId) {
        const peer = await this.#peer(userId);
        if (peer._ !== "inputPeerUser") {
          throw new Error(`chat ${userId} is not a private chat with a user`);
        }
        return peer;
      }
      /** A raw call, its error mapped to Telegram's code. */
      async #call(work) {
        await this.#connect();
        try {
          return await work();
        } catch (error) {
          throw mapped(error);
        }
      }
      async knowsUser(userId) {
        await this.#connect();
        try {
          const peer = await this.#tg.storage.peers.getById(userId);
          return peer?._ === "inputPeerUser";
        } catch (error) {
          throw mapped(error);
        }
      }
      async resolveByMessage(userId, messageId) {
        return this.#call(async () => {
          const got = await this.#tg.call({
            _: "messages.getMessages",
            id: [{ _: "inputMessageID", id: messageId }]
          });
          if (got._ === "messages.messagesNotModified") {
            return false;
          }
          const message = got.messages.find((each) => each.id === messageId);
          if (message === void 0 || message._ === "messageEmpty" || message.peerId?._ !== "peerUser" || message.peerId.userId !== userId) {
            return false;
          }
          await this.#tg.storage.peers.updatePeersFrom(got);
          const peer = await this.#tg.storage.peers.getById(userId);
          return peer?._ === "inputPeerUser";
        });
      }
      async resolveUsername(username) {
        return this.#call(async () => {
          const resolved = await this.#tg.call({ _: "contacts.resolveUsername", username });
          await this.#tg.storage.peers.updatePeersFrom(resolved);
          return resolved.peer._ === "peerUser" ? resolved.peer.userId : void 0;
        });
      }
      async peerSettings(userId) {
        const peer = await this.#userPeer(userId);
        return this.#call(async () => {
          const got = await this.#tg.call({ _: "messages.getPeerSettings", peer });
          return { reportSpam: got.settings.reportSpam === true };
        });
      }
      async reportSpam(userId) {
        const peer = await this.#userPeer(userId);
        await this.#call(() => this.#tg.call({ _: "messages.reportSpam", peer }));
      }
      async reportPeerSpam(userId) {
        const peer = await this.#userPeer(userId);
        await this.#call(
          () => this.#tg.call({
            _: "account.reportPeer",
            peer,
            reason: { _: "inputReportReasonSpam" },
            message: ""
          })
        );
      }
      async block(userId) {
        const peer = await this.#userPeer(userId);
        await this.#call(() => this.#tg.call({ _: "contacts.block", id: peer }));
      }
      async unblock(userId) {
        const peer = await this.#userPeer(userId);
        await this.#call(() => this.#tg.call({ _: "contacts.unblock", id: peer }));
      }
      async deleteHistory(userId, revoke) {
        const peer = await this.#userPeer(userId);
        await this.#call(
          () => this.#tg.deleteHistory(peer, { mode: revoke ? "revoke" : "delete", maxId: 0 })
        );
      }
      async database() {
        await this.#connect();
        return this.#storage.driver.db;
      }
      async close() {
        await this.#tg.destroy();
      }
    };
    __name(mtcuteLibrary, "mtcuteLibrary");
  }
});

// src/envoy/run.ts
var run_exports = {};
__export(run_exports, {
  diskEnvoyFiles: () => diskEnvoyFiles,
  runEnvoy: () => runEnvoy
});
import { watch } from "node:fs";
import { appendFile as appendFile2, chmod as chmod3, lstat as lstat2, mkdir as mkdir3, readFile as readFile5, rename as rename2, rm as rm4 } from "node:fs/promises";
import { homedir as homedir4, hostname as hostname2, userInfo as userInfo2 } from "node:os";
async function envoyTracer(version, log) {
  const telemetry = await configuredTracing(void 0, log);
  const host = hostname2();
  const user = userInfo2().username;
  return fileTracer({
    telemetry,
    file: envoyTracesFilePath,
    resource: resourceAttributes({
      "service.name": "teleclaude-envoy",
      "service.version": version,
      "service.instance.id": `${host}:${process.pid}`,
      "host.name": host,
      "process.owner": user,
      "process.pid": process.pid
    }),
    scope: { name: "teleclaude.envoy", version },
    warn: log
  });
}
async function connectBot(name) {
  const config = await loadConfig(defaultConfigPath());
  const bot = config.bots.get(name);
  if (bot === void 0) {
    throw new Error(`there is no bot ${name} in the config`);
  }
  if (bot.remote !== void 0) {
    throw new Error(
      `${name}'s switchboard is another OS user's or on another host: the envoy links only to its own user's`
    );
  }
  return SwitchboardConnection.connect(targetPaths(bot).socket);
}
async function runEnvoy() {
  const log = /* @__PURE__ */ __name((line) => {
    process.stderr.write(`[envoy] ${(/* @__PURE__ */ new Date()).toISOString()} ${line}
`);
  }, "log");
  const uid = process.getuid?.();
  if (uid === void 0) {
    log("this platform has no user ids: the envoy can't check its files' owner");
    return 2;
  }
  process.umask(63);
  const runtime = await ensureRuntimeDir();
  const paths = envoyRuntimePaths(runtime);
  const lock = await acquireLock(paths.lock, { isServing: /* @__PURE__ */ __name(() => socketIsServing(paths.socket), "isServing") });
  if (lock === void 0) {
    log("another envoy runs for this user; exiting");
    return 0;
  }
  try {
    await rm4(paths.socket, { force: true });
    const version = readBuild().version;
    const tracer = await envoyTracer(version, log);
    traceProcessRequests(() => tracer);
    let library;
    const loadLibrary2 = libraryLoader(diskLibraryLoaderDeps(log));
    const links = new Links({
      connect: connectBot,
      version,
      log,
      // The switchboards' events (the owner's login from the bot) and links' ends, to the envoy.
      onEvent: /* @__PURE__ */ __name((account, bot, event, trace) => envoy.linkEvent(account, bot, event, trace), "onEvent"),
      onClose: /* @__PURE__ */ __name((account, bot) => envoy.linkClosed(account, bot), "onClose"),
      // A switchboard took an account's rename: the journal drops it for that bot.
      onRenamed: /* @__PURE__ */ __name((account, from, bot) => envoy.renameTold(account, from, bot), "onRenamed")
    });
    const envoy = new Envoy({
      paths: envoyPaths(homedir4()),
      files: diskEnvoyFiles,
      uid,
      version,
      log,
      tracer,
      links,
      library: /* @__PURE__ */ __name(() => {
        library ??= loadLibrary2().then(mtcuteLibrary).catch((error) => {
          library = void 0;
          throw error;
        });
        return library;
      }, "library")
    });
    const watcher = watch(runtime, (_event, file) => {
      if (typeof file === "string" && file.endsWith(".sock") && file !== "envoy.sock") {
        links.retry();
      }
    });
    watcher.on("error", (error) => log(`watching ${runtime} failed: ${error.message}`));
    const server = envoyServer();
    let stop2 = /* @__PURE__ */ __name(() => {
    }, "stop");
    const stopped = new Promise((resolve) => {
      stop2 = resolve;
    });
    serveEnvoy(server, envoy, { log, onStop: /* @__PURE__ */ __name(() => stop2(), "onStop") });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(paths.socket, () => {
        server.off("error", reject);
        resolve();
      });
    });
    await chmod3(paths.socket, 384);
    log(`${version}: serving ${paths.socket} (accounts in ${envoyPaths(homedir4()).file})`);
    await envoy.sync();
    process.once("SIGTERM", () => stop2());
    process.once("SIGINT", () => stop2());
    await stopped;
    watcher.close();
    await envoy.stop();
    server.close();
    await rm4(paths.socket, { force: true });
    log("stopped");
    return 0;
  } finally {
    await lock.release();
  }
}
var diskEnvoyFiles;
var init_run = __esm({
  "src/envoy/run.ts"() {
    "use strict";
    init_client();
    init_config();
    init_config_edit();
    init_envoy();
    init_paths();
    init_switchboard();
    init_configured();
    init_files();
    init_process();
    init_version();
    init_lock();
    init_envoy2();
    init_library();
    init_links();
    init_mtcute();
    diskEnvoyFiles = {
      read: /* @__PURE__ */ __name(async (file) => {
        try {
          return await readFile5(file, "utf8");
        } catch (error) {
          if (error.code === "ENOENT") {
            return void 0;
          }
          throw error;
        }
      }, "read"),
      facts: /* @__PURE__ */ __name(async (file) => {
        try {
          const info = await lstat2(file);
          return {
            kind: info.isSymbolicLink() ? "link" : info.isDirectory() ? "dir" : info.isFile() ? "file" : "other",
            mode: info.mode & 511,
            uid: info.uid
          };
        } catch (error) {
          if (error.code === "ENOENT") {
            return void 0;
          }
          throw error;
        }
      }, "facts"),
      write: /* @__PURE__ */ __name((file, text3) => replaceFile(file, text3, 384), "write"),
      append: /* @__PURE__ */ __name((file, text3) => appendFile2(file, text3, { mode: 384 }), "append"),
      // Never follows a link: a link in its place goes, not what it points at.
      remove: /* @__PURE__ */ __name((file) => rm4(file, { force: true }), "remove"),
      mkdir: /* @__PURE__ */ __name(async (dir) => {
        await mkdir3(dir, { recursive: true, mode: 448 });
      }, "mkdir"),
      // rename(2) would replace an empty folder in its place: refused instead.
      rename: /* @__PURE__ */ __name(async (from, to) => {
        if (await lstat2(to).catch(() => void 0) !== void 0) {
          throw new Error(`${to} is there already`);
        }
        await rename2(from, to);
      }, "rename"),
      removeTree: /* @__PURE__ */ __name((dir) => rm4(dir, { recursive: true, force: true }), "removeTree")
    };
    __name(envoyTracer, "envoyTracer");
    __name(connectBot, "connectBot");
    __name(runEnvoy, "runEnvoy");
  }
});

// src/envoy/main.ts
var import_qrcode = __toESM(require_lib(), 1);
init_envoy();
init_configured();
init_files();
init_process();
init_traces();
init_version();
import { setTimeout as delay2 } from "node:timers/promises";

// src/envoy/cli.ts
init_envoy();
init_launcher();
init_ndjson();
init_paths();
init_scope();
init_switchboard_env();
init_traces();
import { randomBytes as randomBytes2 } from "node:crypto";
import { connect as connect2 } from "node:net";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var ENVOY_SCOPE = "teleclaude-envoy.scope";
function askOver(socket, request) {
  return new Promise((resolve, reject) => {
    const decoder = new NdjsonDecoder(64 * 1024);
    let settled = false;
    const done = /* @__PURE__ */ __name((error, reply) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.removeAllListeners("data");
      socket.end();
      if (error !== void 0) {
        reject(error);
      } else {
        resolve(reply);
      }
    }, "done");
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      let values;
      try {
        values = decoder.push(chunk);
      } catch {
        done(new Error("the envoy's answer is not valid"));
        return;
      }
      for (const value of values) {
        const reply = parseEnvoyReply(value);
        done(
          reply === void 0 || reply.id !== request.id ? new Error("the envoy's answer is not valid") : void 0,
          reply
        );
        return;
      }
    });
    socket.once("error", (error) => done(new Error(`the envoy: ${error.message}`)));
    socket.once("close", () => done(new Error("the envoy closed the connection")));
    socket.write(envoyLine(request));
  });
}
__name(askOver, "askOver");
function connectSocket(file) {
  return new Promise((resolve, reject) => {
    const socket = connect2(file);
    socket.once("connect", () => {
      socket.off("error", reject);
      resolve(socket);
    });
    socket.once("error", reject);
  });
}
__name(connectSocket, "connectSocket");
function envoyAsker(script) {
  return async (request, start) => {
    const paths = envoyRuntimePaths(await ensureRuntimeDir());
    const socket = start ? await connectOrStart({
      connect: /* @__PURE__ */ __name(() => connectSocket(paths.socket), "connect"),
      command: [process.execPath, "--no-deprecation", script, "run"],
      logPath: paths.log,
      env: switchboardEnv(),
      what: "the envoy",
      ...canUseScope() && { scopeUnit: ENVOY_SCOPE }
    }) : await connectSocket(paths.socket);
    return askOver(socket, request);
  };
}
__name(envoyAsker, "envoyAsker");
var askEnvoy = /* @__PURE__ */ __name((request, start) => envoyAsker(fileURLToPath2(import.meta.url))(request, start), "askEnvoy");
async function envoyRunning() {
  const paths = envoyRuntimePaths(await ensureRuntimeDir());
  try {
    (await connectSocket(paths.socket)).destroy();
    return true;
  } catch {
    return false;
  }
}
__name(envoyRunning, "envoyRunning");
function tracedEnvoySend(tracer, send) {
  return async (request, start) => {
    const traces = tracer();
    if (!traces.enabled || request.traceparent !== void 0) {
      return send(request, start);
    }
    const span = traces.start(request.type, {
      kind: "client",
      attributes: {
        "teleclaude.envoy.request": request.type,
        "teleclaude.envoy.account": "account" in request ? request.account : void 0
      }
    });
    try {
      const reply = await traces.run(
        span,
        () => send({ ...request, ...traceContextOf(span) }, start)
      );
      if (reply.ok) {
        span.setAttribute("teleclaude.outcome", "ok");
      } else {
        span.setAttributes({ "teleclaude.outcome": "refused", "error.type": "refused" });
        span.fail("refused");
      }
      return reply;
    } catch (error) {
      span.setAttributes({ "teleclaude.outcome": "no-answer", "error.type": "no-answer" });
      span.fail("no-answer");
      throw error;
    } finally {
      span.end();
    }
  };
}
__name(tracedEnvoySend, "tracedEnvoySend");
var nextId = 1;
var GONE_TIMEOUT_MS = 5e3;
async function ensureEnvoy(deps) {
  let theirs;
  try {
    const reply = await deps.send({ id: nextId++, type: "version" }, true);
    theirs = reply.ok && reply.type === "version" ? reply.version : "an older version";
  } catch (error) {
    if (!await deps.running()) {
      throw error;
    }
    theirs = "an older version";
  }
  if (theirs === deps.version) {
    return;
  }
  deps.err(`the envoy runs ${theirs}, this command ${deps.version}: restarting it`);
  try {
    await deps.send({ id: nextId++, type: "stop" }, false);
  } catch {
  }
  for (let waited = 0; await deps.running(); waited += 50) {
    if (waited >= GONE_TIMEOUT_MS) {
      deps.err("the old envoy is still there; going on with it");
      return;
    }
    await deps.sleep(50);
  }
  await deps.send({ id: nextId++, type: "version" }, true);
}
__name(ensureEnvoy, "ensureEnvoy");
function stateText(state, until) {
  return until === void 0 ? state : `${state} until ${new Date(until).toISOString().slice(0, 19).replace("T", " ")} UTC`;
}
__name(stateText, "stateText");
async function status(deps) {
  let reply;
  try {
    reply = await deps.send({ id: nextId++, type: "status" }, false);
  } catch (error) {
    deps.out(`the envoy isn't running (${error.message})`);
    deps.out("teleclaude envoy login starts it, and so does a runner whose bots use an account");
    return 1;
  }
  if (!reply.ok) {
    deps.err(`teleclaude: the envoy: ${reply.error}`);
    return 1;
  }
  if (reply.type !== "status") {
    deps.err("teleclaude: the envoy answered with something else than its status");
    return 1;
  }
  deps.out(`the envoy ${reply.version} runs`);
  if (reply.library !== void 0) {
    deps.out(`its library: ${reply.library}`);
  }
  for (const warning of reply.warnings) {
    deps.out(`warning: ${warning}`);
  }
  if (reply.accounts.length === 0) {
    deps.out("no accounts (envoy.yaml names none)");
  }
  for (const account of reply.accounts) {
    deps.out(
      `account ${account.name} (api_id ${account.apiId}): ${stateText(account.state, account.until)}${account.userId === void 0 ? "" : `, Telegram user ${account.userId}`}${account.problem === void 0 ? "" : ` (${account.problem})`}`
    );
    for (const bot of account.bots) {
      const link = account.links.find((each) => each.bot === bot);
      deps.out(
        `  bot ${bot}: ${link === void 0 ? "not linked (the account isn't logged in)" : link.state}${link?.reason === void 0 ? "" : ` (${link.reason})`}`
      );
    }
  }
  return 0;
}
__name(status, "status");
async function stop(deps) {
  try {
    const reply = await deps.send({ id: nextId++, type: "stop" }, false);
    if (!reply.ok) {
      deps.err(`teleclaude: the envoy: ${reply.error}`);
      return 1;
    }
  } catch {
    deps.out("the envoy isn't running");
    return 0;
  }
  deps.out("the envoy stopped; the next login, or a runner whose bots use an account, starts it");
  return 0;
}
__name(stop, "stop");
function askPrompt(ask, hint, retry) {
  const again = retry === true ? "That was not right. " : "";
  switch (ask) {
    case "api-hash":
      return `${again}The api_hash of your app (my.telegram.org, API development tools): `;
    case "phone":
      return `${again}The account's phone number, in international format (+...): `;
    case "code":
      return `${again}The login code Telegram sent${hint === void 0 ? "" : ` (by ${hint})`}: `;
    case "password":
      return `${again}The account's 2FA password${hint === void 0 ? "" : ` (hint: ${hint})`}: `;
  }
}
__name(askPrompt, "askPrompt");
async function login(account, method, deps) {
  try {
    await ensureEnvoy(deps);
  } catch (error) {
    deps.err(`teleclaude: the envoy can't be started: ${error.message}`);
    return 1;
  }
  const id = randomBytes2(9).toString("base64url");
  let cancelled = false;
  deps.onInterrupt?.(async () => {
    cancelled = true;
    await deps.send({ id: nextId++, type: "login-cancel", login: id }, false).catch(() => void 0);
  });
  let reply = await deps.send(
    { id: nextId++, type: "login-start", login: id, account, method },
    false
  );
  for (; ; ) {
    if (!reply.ok) {
      deps.err(`teleclaude: the envoy: ${reply.error}`);
      return 1;
    }
    if (reply.type !== "login-step") {
      deps.err("teleclaude: the envoy answered with something else than the login's next step");
      return 1;
    }
    const step = reply.step;
    switch (step.kind) {
      case "qr":
        await deps.showQr(step.url);
        deps.out(
          "Scan it with Telegram on a device logged in to the account (Settings, Devices, Link Desktop Device); a new one follows when it expires."
        );
        break;
      case "ask": {
        const answer = await deps.readSecret(askPrompt(step.ask, step.hint, step.retry));
        if (cancelled) {
          return 130;
        }
        const answered = await deps.send(
          { id: nextId++, type: "login-answer", login: id, answer },
          false
        );
        if (!answered.ok) {
          deps.err(`teleclaude: the envoy: ${answered.error}`);
          return 1;
        }
        break;
      }
      case "done":
        deps.out(
          `Logged in to account ${account} as Telegram user ${step.userId}. Telegram announces the new session in your other apps; it is yours to confirm there.`
        );
        if (step.merged === true && step.account !== void 0) {
          deps.out(
            `Account ${step.account} holds this Telegram user already: ${account} is merged into it (one account per Telegram user), and the new session is logged out.`
          );
        } else if (step.account !== void 0 && step.account !== account) {
          deps.out(`The account is named ${step.account} now, after the Telegram username.`);
        } else if (step.kept === "taken") {
          deps.out(
            `The account keeps the name ${account}: the Telegram username's is taken by another account.`
          );
        }
        return 0;
      case "failed":
        deps.err(`teleclaude: the login ended: ${step.error}`);
        return cancelled ? 130 : 1;
    }
    reply = await deps.send({ id: nextId++, type: "login-next", login: id }, false);
  }
}
__name(login, "login");
async function logout(account, deps) {
  try {
    await ensureEnvoy(deps);
  } catch (error) {
    deps.err(`teleclaude: the envoy can't be started: ${error.message}`);
    return 1;
  }
  const reply = await deps.send({ id: nextId++, type: "logout", account }, false);
  if (!reply.ok) {
    deps.err(`teleclaude: the envoy: ${reply.error}`);
    return 1;
  }
  deps.out(`account ${account} is logged out; its session and cache are deleted`);
  return 0;
}
__name(logout, "logout");

// src/envoy/main.ts
init_library();

// src/envoy/terminal.ts
import { createInterface } from "node:readline";
function applyKeys(typed, chunk) {
  let text3 = typed;
  for (const char of chunk) {
    if (char === "") {
      return { typed: text3, interrupted: true };
    }
    if (char === "\r" || char === "\n" || char === "") {
      return { typed: text3, done: true };
    }
    if (char === "\x7F" || char === "\b") {
      text3 = text3.slice(0, -1);
      continue;
    }
    if (char >= " ") {
      text3 += char;
    }
  }
  return { typed: text3 };
}
__name(applyKeys, "applyKeys");
function readSecret(prompt, input = process.stdin, output = process.stderr) {
  output.write(prompt);
  if (!input.isTTY) {
    return new Promise((resolve, reject) => {
      const lines = createInterface({ input, terminal: false });
      lines.once("line", (line) => {
        lines.close();
        resolve(line.trim());
      });
      lines.once("close", () => reject(new Error("no answer: the input ended")));
    });
  }
  return new Promise((resolve) => {
    let typed = "";
    input.setRawMode(true);
    input.setEncoding("utf8");
    input.resume();
    const onData = /* @__PURE__ */ __name((chunk) => {
      const next = applyKeys(typed, chunk);
      typed = next.typed;
      if (next.interrupted === true) {
        finish();
        output.write("\n");
        process.kill(process.pid, "SIGINT");
        return;
      }
      if (next.done === true) {
        finish();
        output.write("\n");
        resolve(typed.trim());
      }
    }, "onData");
    const finish = /* @__PURE__ */ __name(() => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
    }, "finish");
    input.on("data", onData);
  });
}
__name(readSecret, "readSecret");

// src/envoy/main.ts
var ENVOY_USAGE = `Usage:
  teleclaude envoy login <account> [--phone]
      Log the envoy in to a Telegram account of envoy.yaml, here in the terminal: by a QR
      code scanned in Telegram on a device logged in to it, or (--phone) by its phone number,
      the code Telegram sends and the 2FA password. Asks for the api_hash first, once.
  teleclaude envoy logout <account>
      Log the account out of Telegram and delete its session and cache.
  teleclaude envoy status
      Whether this OS user's envoy runs, its accounts (from ~/.config/teleclaude/envoy.yaml),
      each one's state and its links to the bots' switchboards; never a secret.
  teleclaude envoy stop
      Stop it; the next login, or a runner whose bots use an account, starts it again.
  teleclaude envoy install
      Install its library (mtcute, with its native SQLite) for this Node, with npm. The envoy
      does it by itself when it can't load it (after an upgrade); this is the manual way.
  teleclaude envoy run
      Run it here, in the foreground.

The envoy holds a user login to your own Telegram account, for its later uses (the history
backfill of secretary mode first): docs/envoy.md.`;
function parseEnvoyArgs(args) {
  const [action, ...rest] = args;
  if (action === void 0 || ["--help", "-h", "help"].includes(action) || rest.includes("--help")) {
    return { kind: "help" };
  }
  switch (action) {
    case "run":
    case "status":
    case "stop":
    case "install":
    case "ensure":
      return rest.length === 0 ? { kind: action } : { kind: "error", message: `envoy ${action}: unexpected "${rest[0]}"` };
    case "login":
    case "logout": {
      const words = rest.filter((arg) => arg !== "--phone");
      const account = words[0];
      if (account === void 0 || words.length > 1 || !ACCOUNT_NAME.test(account)) {
        return { kind: "error", message: `envoy ${action} takes an account's name` };
      }
      if (action === "logout") {
        return rest.includes("--phone") ? { kind: "error", message: "envoy logout takes no --phone" } : { kind: "logout", account };
      }
      return { kind: "login", account, phone: rest.includes("--phone") };
    }
    default:
      return {
        kind: "error",
        message: "envoy takes login, logout, status, stop, install or run"
      };
  }
}
__name(parseEnvoyArgs, "parseEnvoyArgs");
var out = /* @__PURE__ */ __name((line) => {
  process.stdout.write(`${line}
`);
}, "out");
var err = /* @__PURE__ */ __name((line) => {
  process.stderr.write(`${line}
`);
}, "err");
function cliDeps(tracer, version) {
  return {
    send: tracedEnvoySend(() => tracer, askEnvoy),
    running: envoyRunning,
    version,
    out,
    err,
    readSecret: /* @__PURE__ */ __name((prompt) => readSecret(prompt), "readSecret"),
    showQr: /* @__PURE__ */ __name(async (url) => {
      process.stdout.write(await import_qrcode.default.toString(url, { type: "terminal", small: true }));
    }, "showQr"),
    sleep: /* @__PURE__ */ __name((ms) => delay2(ms), "sleep"),
    onInterrupt: /* @__PURE__ */ __name((cancel) => {
      process.once("SIGINT", () => {
        void cancel().finally(() => process.exit(130));
      });
    }, "onInterrupt")
  };
}
__name(cliDeps, "cliDeps");
async function command(parsed, tracer, version) {
  const deps = cliDeps(tracer, version);
  switch (parsed.kind) {
    case "help":
      out(ENVOY_USAGE);
      return 0;
    case "error":
      err(`teleclaude: ${parsed.message}`);
      err(ENVOY_USAGE);
      return 2;
    case "run": {
      const { runEnvoy: runEnvoy2 } = await Promise.resolve().then(() => (init_run(), run_exports));
      return runEnvoy2();
    }
    case "status":
      return status(deps);
    case "stop":
      return stop(deps);
    case "ensure":
      try {
        await ensureEnvoy(deps);
        return 0;
      } catch (error) {
        err(`teleclaude: the envoy can't be started: ${error.message}`);
        return 1;
      }
    case "install":
      try {
        await installLibrary({ out });
        return 0;
      } catch (error) {
        err(`teleclaude: ${error.message}`);
        return 1;
      }
    case "login":
      return login(parsed.account, parsed.phone ? "phone" : "qr", deps);
    case "logout":
      return logout(parsed.account, deps);
  }
}
__name(command, "command");
async function main() {
  const parsed = parseEnvoyArgs(process.argv.slice(2));
  const version = readBuild().version;
  if (parsed.kind === "run" || parsed.kind === "help" || parsed.kind === "error") {
    return command(parsed, new Tracer({ enabled: false }), version);
  }
  const log = /* @__PURE__ */ __name((line) => err(`teleclaude: ${line}`), "log");
  const tracer = processTracer({
    telemetry: await configuredTracing(void 0, log),
    file: /* @__PURE__ */ __name((dir) => processTracesFilePath(dir, "cli"), "file"),
    service: "cli",
    version,
    shared: true,
    warn: log
  });
  traceProcessRequests(() => tracer);
  return commandSpan(
    tracer,
    `teleclaude envoy ${parsed.kind}`,
    {
      parent: traceContextFromEnv(process.env),
      attributes: { "teleclaude.command": "envoy", "teleclaude.envoy.action": parsed.kind }
    },
    () => command(parsed, tracer, version)
  );
}
__name(main, "main");
main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`teleclaude: ${error.message}
`);
    process.exitCode = 1;
  }
);
export {
  ENVOY_USAGE,
  parseEnvoyArgs
};
//# sourceMappingURL=envoy.mjs.map
