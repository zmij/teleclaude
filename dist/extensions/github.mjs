import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __name = (target, value2) => __defProp(target, "name", { value: value2, configurable: true });
var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});
var __commonJS = (cb, mod) => function __require2() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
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
    var isMap7 = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === MAP, "isMap");
    var isPair = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === PAIR, "isPair");
    var isScalar3 = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === SCALAR, "isScalar");
    var isSeq4 = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === SEQ, "isSeq");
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
    var hasAnchor = /* @__PURE__ */ __name((node) => (isScalar3(node) || isCollection2(node)) && !!node.anchor, "hasAnchor");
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
    exports.isMap = isMap7;
    exports.isNode = isNode2;
    exports.isPair = isPair;
    exports.isScalar = isScalar3;
    exports.isSeq = isSeq4;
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
    function visit_(key, node, visitor, path8) {
      const ctrl = callVisitor(key, node, visitor, path8);
      if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
        replaceNode(key, path8, ctrl);
        return visit_(key, ctrl, visitor, path8);
      }
      if (typeof ctrl !== "symbol") {
        if (identity.isCollection(node)) {
          path8 = Object.freeze(path8.concat(node));
          for (let i = 0; i < node.items.length; ++i) {
            const ci = visit_(i, node.items[i], visitor, path8);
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
          path8 = Object.freeze(path8.concat(node));
          const ck = visit_("key", node.key, visitor, path8);
          if (ck === BREAK)
            return BREAK;
          else if (ck === REMOVE)
            node.key = null;
          const cv = visit_("value", node.value, visitor, path8);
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
    async function visitAsync_(key, node, visitor, path8) {
      const ctrl = await callVisitor(key, node, visitor, path8);
      if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
        replaceNode(key, path8, ctrl);
        return visitAsync_(key, ctrl, visitor, path8);
      }
      if (typeof ctrl !== "symbol") {
        if (identity.isCollection(node)) {
          path8 = Object.freeze(path8.concat(node));
          for (let i = 0; i < node.items.length; ++i) {
            const ci = await visitAsync_(i, node.items[i], visitor, path8);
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
          path8 = Object.freeze(path8.concat(node));
          const ck = await visitAsync_("key", node.key, visitor, path8);
          if (ck === BREAK)
            return BREAK;
          else if (ck === REMOVE)
            node.key = null;
          const cv = await visitAsync_("value", node.value, visitor, path8);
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
    function callVisitor(key, node, visitor, path8) {
      if (typeof visitor === "function")
        return visitor(key, node, path8);
      if (identity.isMap(node))
        return visitor.Map?.(key, node, path8);
      if (identity.isSeq(node))
        return visitor.Seq?.(key, node, path8);
      if (identity.isPair(node))
        return visitor.Pair?.(key, node, path8);
      if (identity.isScalar(node))
        return visitor.Scalar?.(key, node, path8);
      if (identity.isAlias(node))
        return visitor.Alias?.(key, node, path8);
      return void 0;
    }
    __name(callVisitor, "callVisitor");
    function replaceNode(key, path8, node) {
      const parent = path8[path8.length - 1];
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
    function toJS(value2, arg, ctx) {
      if (Array.isArray(value2))
        return value2.map((v, i) => toJS(v, String(i), ctx));
      if (value2 && typeof value2.toJSON === "function") {
        if (!ctx || !identity.hasAnchor(value2))
          return value2.toJSON(arg, ctx);
        const data = { aliasCount: 0, count: 1, res: void 0 };
        ctx.anchors.set(value2, data);
        ctx.onCreate = (res2) => {
          data.res = res2;
          delete ctx.onCreate;
        };
        const res = value2.toJSON(arg, ctx);
        if (ctx.onCreate)
          ctx.onCreate(res);
        return res;
      }
      if (typeof value2 === "bigint" && !ctx?.keep)
        return Number(value2);
      return value2;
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
    var isScalarValue = /* @__PURE__ */ __name((value2) => !value2 || typeof value2 !== "function" && typeof value2 !== "object", "isScalarValue");
    var Scalar = class extends Node.NodeBase {
      static {
        __name(this, "Scalar");
      }
      constructor(value2) {
        super(identity.SCALAR);
        this.value = value2;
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
    function findTagObject(value2, tagName, tags) {
      if (tagName) {
        const match = tags.filter((t) => t.tag === tagName);
        const tagObj = match.find((t) => !t.format) ?? match[0];
        if (!tagObj)
          throw new Error(`Tag ${tagName} not found`);
        return tagObj;
      }
      return tags.find((t) => t.identify?.(value2) && !t.format);
    }
    __name(findTagObject, "findTagObject");
    function createNode(value2, tagName, ctx) {
      if (identity.isDocument(value2))
        value2 = value2.contents;
      if (identity.isNode(value2))
        return value2;
      if (identity.isPair(value2)) {
        const map2 = ctx.schema[identity.MAP].createNode?.(ctx.schema, null, ctx);
        map2.items.push(value2);
        return map2;
      }
      if (value2 instanceof String || value2 instanceof Number || value2 instanceof Boolean || typeof BigInt !== "undefined" && value2 instanceof BigInt) {
        value2 = value2.valueOf();
      }
      const { aliasDuplicateObjects, onAnchor, onTagObj, schema, sourceObjects } = ctx;
      let ref = void 0;
      if (aliasDuplicateObjects && value2 && typeof value2 === "object") {
        ref = sourceObjects.get(value2);
        if (ref) {
          ref.anchor ?? (ref.anchor = onAnchor(value2));
          return new Alias.Alias(ref.anchor);
        } else {
          ref = { anchor: null, node: null };
          sourceObjects.set(value2, ref);
        }
      }
      if (tagName?.startsWith("!!"))
        tagName = defaultTagPrefix + tagName.slice(2);
      let tagObj = findTagObject(value2, tagName, schema.tags);
      if (!tagObj) {
        if (value2 && typeof value2.toJSON === "function") {
          value2 = value2.toJSON();
        }
        if (!value2 || typeof value2 !== "object") {
          const node2 = new Scalar.Scalar(value2);
          if (ref)
            ref.node = node2;
          return node2;
        }
        tagObj = value2 instanceof Map ? schema[identity.MAP] : Symbol.iterator in Object(value2) ? schema[identity.SEQ] : schema[identity.MAP];
      }
      if (onTagObj) {
        onTagObj(tagObj);
        delete ctx.onTagObj;
      }
      const node = tagObj?.createNode ? tagObj.createNode(ctx.schema, value2, ctx) : typeof tagObj?.nodeClass?.from === "function" ? tagObj.nodeClass.from(ctx.schema, value2, ctx) : new Scalar.Scalar(value2);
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
    function collectionFromPath(schema, path8, value2) {
      let v = value2;
      for (let i = path8.length - 1; i >= 0; --i) {
        const k = path8[i];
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
    var isEmptyPath = /* @__PURE__ */ __name((path8) => path8 == null || typeof path8 === "object" && !!path8[Symbol.iterator]().next().done, "isEmptyPath");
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
      addIn(path8, value2) {
        if (isEmptyPath(path8))
          this.add(value2);
        else {
          const [key, ...rest] = path8;
          const node = this.get(key, true);
          if (identity.isCollection(node))
            node.addIn(rest, value2);
          else if (node === void 0 && this.schema)
            this.set(key, collectionFromPath(this.schema, rest, value2));
          else
            throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
        }
      }
      /**
       * Removes a value from the collection.
       * @returns `true` if the item was found and removed.
       */
      deleteIn(path8) {
        const [key, ...rest] = path8;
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
      getIn(path8, keepScalar) {
        const [key, ...rest] = path8;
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
      hasIn(path8) {
        const [key, ...rest] = path8;
        if (rest.length === 0)
          return this.has(key);
        const node = this.get(key, true);
        return identity.isCollection(node) ? node.hasIn(rest) : false;
      }
      /**
       * Sets a value in this collection. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       */
      setIn(path8, value2) {
        const [key, ...rest] = path8;
        if (rest.length === 0) {
          this.set(key, value2);
        } else {
          const node = this.get(key, true);
          if (identity.isCollection(node))
            node.setIn(rest, value2);
          else if (node === void 0 && this.schema)
            this.set(key, collectionFromPath(this.schema, rest, value2));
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
    function foldFlowLines(text4, indent, mode = "flow", { indentAtStart, lineWidth = 80, minContentWidth = 20, onFold, onOverflow } = {}) {
      if (!lineWidth || lineWidth < 0)
        return text4;
      if (lineWidth < minContentWidth)
        minContentWidth = 0;
      const endStep = Math.max(1 + minContentWidth, 1 + lineWidth - indent.length);
      if (text4.length <= endStep)
        return text4;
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
        i = consumeMoreIndentedLines(text4, i, indent.length);
        if (i !== -1)
          end = i + endStep;
      }
      for (let ch; ch = text4[i += 1]; ) {
        if (mode === FOLD_QUOTED && ch === "\\") {
          escStart = i;
          switch (text4[i + 1]) {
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
            i = consumeMoreIndentedLines(text4, i, indent.length);
          end = i + indent.length + endStep;
          split = void 0;
        } else {
          if (ch === " " && prev && prev !== " " && prev !== "\n" && prev !== "	") {
            const next = text4[i + 1];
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
                ch = text4[i += 1];
                overflow = true;
              }
              const j = i > escEnd + 1 ? i - 2 : escStart - 1;
              if (escapedFolds[j])
                return text4;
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
        return text4;
      if (onFold)
        onFold();
      let res = text4.slice(0, folds[0]);
      for (let i2 = 0; i2 < folds.length; ++i2) {
        const fold = folds[i2];
        const end2 = folds[i2 + 1] || text4.length;
        if (fold === 0)
          res = `
${indent}${text4.slice(0, end2)}`;
        else {
          if (mode === FOLD_QUOTED && escapedFolds[fold])
            res += `${text4[fold]}\\`;
          res += `
${indent}${text4.slice(fold + 1, end2)}`;
        }
      }
      return res;
    }
    __name(foldFlowLines, "foldFlowLines");
    function consumeMoreIndentedLines(text4, i, indent) {
      let end = i;
      let start = i + 1;
      let ch = text4[start];
      while (ch === " " || ch === "	") {
        if (i < start + indent) {
          ch = text4[++i];
        } else {
          do {
            ch = text4[++i];
          } while (ch && ch !== "\n");
          end = i;
          start = i + 1;
          ch = text4[start];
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
    function doubleQuotedString(value2, ctx) {
      const json = JSON.stringify(value2);
      if (ctx.options.doubleQuotedAsJSON)
        return json;
      const { implicitKey } = ctx;
      const minMultiLineLength = ctx.options.doubleQuotedMinMultiLineLength;
      const indent = ctx.indent || (containsDocumentMarker(value2) ? "  " : "");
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
                const code2 = json.substr(i + 2, 4);
                switch (code2) {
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
                    if (code2.substr(0, 2) === "00")
                      str += "\\x" + code2.substr(2);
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
    function singleQuotedString(value2, ctx) {
      if (ctx.options.singleQuote === false || ctx.implicitKey && value2.includes("\n") || /[ \t]\n|\n[ \t]/.test(value2))
        return doubleQuotedString(value2, ctx);
      const indent = ctx.indent || (containsDocumentMarker(value2) ? "  " : "");
      const res = "'" + value2.replace(/'/g, "''").replace(/\n+/g, `$&
${indent}`) + "'";
      return ctx.implicitKey ? res : foldFlowLines.foldFlowLines(res, indent, foldFlowLines.FOLD_FLOW, getFoldOptions(ctx, false));
    }
    __name(singleQuotedString, "singleQuotedString");
    function quotedString(value2, ctx) {
      const { singleQuote } = ctx.options;
      let qs;
      if (singleQuote === false)
        qs = doubleQuotedString;
      else {
        const hasDouble = value2.includes('"');
        const hasSingle = value2.includes("'");
        if (hasDouble && !hasSingle)
          qs = singleQuotedString;
        else if (hasSingle && !hasDouble)
          qs = doubleQuotedString;
        else
          qs = singleQuote ? singleQuotedString : doubleQuotedString;
      }
      return qs(value2, ctx);
    }
    __name(quotedString, "quotedString");
    var blockEndNewlines;
    try {
      blockEndNewlines = new RegExp("(^|(?<!\n))\n+(?!\n|$)", "g");
    } catch {
      blockEndNewlines = /\n+(?!\n|$)/g;
    }
    function blockString({ comment, type, value: value2 }, ctx, onComment, onChompKeep) {
      const { blockQuote, commentString, lineWidth } = ctx.options;
      if (!blockQuote || /\n[\t ]+$/.test(value2)) {
        return quotedString(value2, ctx);
      }
      const indent = ctx.indent || (ctx.forceBlockIndent || containsDocumentMarker(value2) ? "  " : "");
      const literal = blockQuote === "literal" ? true : blockQuote === "folded" || type === Scalar.Scalar.BLOCK_FOLDED ? false : type === Scalar.Scalar.BLOCK_LITERAL ? true : !lineLengthOverLimit(value2, lineWidth, indent.length);
      if (!value2)
        return literal ? "|\n" : ">\n";
      let chomp;
      let endStart;
      for (endStart = value2.length; endStart > 0; --endStart) {
        const ch = value2[endStart - 1];
        if (ch !== "\n" && ch !== "	" && ch !== " ")
          break;
      }
      let end = value2.substring(endStart);
      const endNlPos = end.indexOf("\n");
      if (endNlPos === -1) {
        chomp = "-";
      } else if (value2 === end || endNlPos !== end.length - 1) {
        chomp = "+";
        if (onChompKeep)
          onChompKeep();
      } else {
        chomp = "";
      }
      if (end) {
        value2 = value2.slice(0, -end.length);
        if (end[end.length - 1] === "\n")
          end = end.slice(0, -1);
        end = end.replace(blockEndNewlines, `$&${indent}`);
      }
      let startWithSpace = false;
      let startEnd;
      let startNlPos = -1;
      for (startEnd = 0; startEnd < value2.length; ++startEnd) {
        const ch = value2[startEnd];
        if (ch === " ")
          startWithSpace = true;
        else if (ch === "\n")
          startNlPos = startEnd;
        else
          break;
      }
      let start = value2.substring(0, startNlPos < startEnd ? startNlPos + 1 : startEnd);
      if (start) {
        value2 = value2.substring(start.length);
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
        const foldedValue = value2.replace(/\n+/g, "\n$&").replace(/(?:^|\n)([\t ].*)(?:([\n\t ]*)\n(?![\n\t ]))?/g, "$1$2").replace(/\n+/g, `$&${indent}`);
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
      value2 = value2.replace(/\n+/g, `$&${indent}`);
      return `|${header}
${indent}${start}${value2}${end}`;
    }
    __name(blockString, "blockString");
    function plainString(item, ctx, onComment, onChompKeep) {
      const { type, value: value2 } = item;
      const { actualString, implicitKey, indent, indentStep, inFlow } = ctx;
      if (implicitKey && value2.includes("\n") || inFlow && /[[\]{},]/.test(value2)) {
        return quotedString(value2, ctx);
      }
      if (/^[\n\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|[\n:][ \t]|[ \t]\n|[\n\t ]#|[\n\t :]$/.test(value2)) {
        return implicitKey || inFlow || !value2.includes("\n") ? quotedString(value2, ctx) : blockString(item, ctx, onComment, onChompKeep);
      }
      if (!implicitKey && !inFlow && type !== Scalar.Scalar.PLAIN && value2.includes("\n")) {
        return blockString(item, ctx, onComment, onChompKeep);
      }
      if (containsDocumentMarker(value2)) {
        if (indent === "") {
          ctx.forceBlockIndent = true;
          return blockString(item, ctx, onComment, onChompKeep);
        } else if (implicitKey && indent === indentStep) {
          return quotedString(value2, ctx);
        }
      }
      const str = value2.replace(/\n+/g, `$&
${indent}`);
      if (actualString) {
        const test = /* @__PURE__ */ __name((tag) => tag.default && tag.tag !== "tag:yaml.org,2002:str" && tag.test?.test(str), "test");
        const { compat, tags } = ctx.doc.schema;
        if (tags.some(test) || compat?.some(test))
          return quotedString(value2, ctx);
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
    function stringifyPair({ key, value: value2 }, ctx, onComment, onChompKeep) {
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
      let explicitKey = !simpleKeys && (!key || keyComment && value2 == null && !ctx.inFlow || identity.isCollection(key) || (identity.isScalar(key) ? key.type === Scalar.Scalar.BLOCK_FOLDED || key.type === Scalar.Scalar.BLOCK_LITERAL : typeof key === "object"));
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
        if (allNullValues || value2 == null) {
          if (keyCommentDone && onComment)
            onComment();
          return str === "" ? "?" : explicitKey ? `? ${str}` : str;
        }
      } else if (allNullValues && !simpleKeys || value2 == null && explicitKey) {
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
      if (identity.isNode(value2)) {
        vsb = !!value2.spaceBefore;
        vcb = value2.commentBefore;
        valueComment = value2.comment;
      } else {
        vsb = false;
        vcb = null;
        valueComment = null;
        if (value2 && typeof value2 === "object")
          value2 = doc.createNode(value2);
      }
      ctx.implicitKey = false;
      if (!explicitKey && !keyComment && identity.isScalar(value2))
        ctx.indentAtStart = str.length + 1;
      chompKeep = false;
      if (!indentSeq && indentStep.length >= 2 && !ctx.inFlow && !explicitKey && identity.isSeq(value2) && !value2.flow && !value2.tag && !value2.anchor) {
        ctx.indent = ctx.indent.substring(2);
      }
      let valueCommentDone = false;
      const valueStr = stringify.stringify(value2, ctx, () => valueCommentDone = true, () => chompKeep = true);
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
      } else if (!explicitKey && identity.isCollection(value2)) {
        const vs0 = valueStr[0];
        const nl0 = valueStr.indexOf("\n");
        const hasNewline = nl0 !== -1;
        const flow = ctx.inFlow ?? value2.flow ?? value2.items.length === 0;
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
      identify: /* @__PURE__ */ __name((value2) => value2 === MERGE_KEY || typeof value2 === "symbol" && value2.description === MERGE_KEY, "identify"),
      default: "key",
      tag: "tag:yaml.org,2002:merge",
      test: /^<<$/,
      resolve: /* @__PURE__ */ __name(() => Object.assign(new Scalar.Scalar(Symbol(MERGE_KEY)), {
        addToJSMap: addMergeToJSMap
      }), "resolve"),
      stringify: /* @__PURE__ */ __name(() => MERGE_KEY, "stringify")
    };
    var isMergeKey = /* @__PURE__ */ __name((ctx, key) => (merge.identify(key) || identity.isScalar(key) && (!key.type || key.type === Scalar.Scalar.PLAIN) && merge.identify(key.value)) && ctx?.doc.schema.tags.some((tag) => tag.tag === merge.tag && tag.default), "isMergeKey");
    function addMergeToJSMap(ctx, map2, value2) {
      const source = resolveAliasValue(ctx, value2);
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
    function mergeValue(ctx, map2, value2) {
      const source = resolveAliasValue(ctx, value2);
      if (!identity.isMap(source))
        throw new Error("Merge sources must be maps or map aliases");
      const srcMap = source.toJSON(null, ctx, Map);
      for (const [key, value3] of srcMap) {
        if (map2 instanceof Map) {
          if (!map2.has(key))
            map2.set(key, value3);
        } else if (map2 instanceof Set) {
          map2.add(key);
        } else if (!Object.prototype.hasOwnProperty.call(map2, key)) {
          Object.defineProperty(map2, key, {
            value: value3,
            writable: true,
            enumerable: true,
            configurable: true
          });
        }
      }
      return map2;
    }
    __name(mergeValue, "mergeValue");
    function resolveAliasValue(ctx, value2) {
      return ctx && identity.isAlias(value2) ? value2.resolve(ctx.doc, ctx) : value2;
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
    function addPairToJSMap(ctx, map2, { key, value: value2 }) {
      if (identity.isNode(key) && key.addToJSMap)
        key.addToJSMap(ctx, map2, value2);
      else if (merge.isMergeKey(ctx, key))
        merge.addMergeToJSMap(ctx, map2, value2);
      else {
        const jsKey = toJS.toJS(key, "", ctx);
        if (map2 instanceof Map) {
          map2.set(jsKey, toJS.toJS(value2, jsKey, ctx));
        } else if (map2 instanceof Set) {
          map2.add(jsKey);
        } else {
          const stringKey = stringifyKey(key, jsKey, ctx);
          const jsValue = toJS.toJS(value2, stringKey, ctx);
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
    function createPair(key, value2, ctx) {
      const k = createNode.createNode(key, void 0, ctx);
      const v = createNode.createNode(value2, void 0, ctx);
      return new Pair(k, v);
    }
    __name(createPair, "createPair");
    var Pair = class _Pair {
      static {
        __name(this, "Pair");
      }
      constructor(key, value2 = null) {
        Object.defineProperty(this, identity.NODE_TYPE, { value: identity.PAIR });
        this.key = key;
        this.value = value2;
      }
      clone(schema) {
        let { key, value: value2 } = this;
        if (identity.isNode(key))
          key = key.clone(schema);
        if (identity.isNode(value2))
          value2 = value2.clone(schema);
        return new _Pair(key, value2);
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
        const add = /* @__PURE__ */ __name((key, value2) => {
          if (typeof replacer === "function")
            value2 = replacer.call(obj, key, value2);
          else if (Array.isArray(replacer) && !replacer.includes(key))
            return;
          if (value2 !== void 0 || keepUndefined)
            map2.items.push(Pair.createPair(key, value2, ctx));
        }, "add");
        if (obj instanceof Map) {
          for (const [key, value2] of obj)
            add(key, value2);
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
      set(key, value2) {
        this.add(new Pair.Pair(key, value2), true);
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
      add(value2) {
        this.items.push(value2);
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
      set(key, value2) {
        const idx = asItemIndex(key);
        if (typeof idx !== "number")
          throw new Error(`Expected a valid index, not ${key}.`);
        const prev = this.items[idx];
        if (identity.isScalar(prev) && Scalar.isScalarValue(value2))
          prev.value = value2;
        else
          this.items[idx] = value2;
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
      identify: /* @__PURE__ */ __name((value2) => typeof value2 === "string", "identify"),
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
      identify: /* @__PURE__ */ __name((value2) => value2 == null, "identify"),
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
      identify: /* @__PURE__ */ __name((value2) => typeof value2 === "boolean", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:bool",
      test: /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/,
      resolve: /* @__PURE__ */ __name((str) => new Scalar.Scalar(str[0] === "t" || str[0] === "T"), "resolve"),
      stringify({ source, value: value2 }, ctx) {
        if (source && boolTag.test.test(source)) {
          const sv = source[0] === "t" || source[0] === "T";
          if (value2 === sv)
            return source;
        }
        return value2 ? ctx.options.trueStr : ctx.options.falseStr;
      }
    };
    exports.boolTag = boolTag;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyNumber.js
var require_stringifyNumber = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/stringify/stringifyNumber.js"(exports) {
    "use strict";
    function stringifyNumber({ format, minFractionDigits, tag, value: value2 }) {
      if (typeof value2 === "bigint")
        return String(value2);
      const num = typeof value2 === "number" ? value2 : Number(value2);
      if (!isFinite(num))
        return isNaN(num) ? ".nan" : num < 0 ? "-.inf" : ".inf";
      let n = Object.is(value2, -0) ? "-0" : JSON.stringify(value2);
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
      identify: /* @__PURE__ */ __name((value2) => typeof value2 === "number", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
      resolve: /* @__PURE__ */ __name((str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY, "resolve"),
      stringify: stringifyNumber.stringifyNumber
    };
    var floatExp = {
      identify: /* @__PURE__ */ __name((value2) => typeof value2 === "number", "identify"),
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
      identify: /* @__PURE__ */ __name((value2) => typeof value2 === "number", "identify"),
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
    var intIdentify = /* @__PURE__ */ __name((value2) => typeof value2 === "bigint" || Number.isInteger(value2), "intIdentify");
    var intResolve = /* @__PURE__ */ __name((str, offset, radix, { intAsBigInt }) => intAsBigInt ? BigInt(str) : parseInt(str.substring(offset), radix), "intResolve");
    function intStringify(node, radix, prefix) {
      const { value: value2 } = node;
      if (intIdentify(value2) && value2 >= 0)
        return prefix + value2.toString(radix);
      return stringifyNumber.stringifyNumber(node);
    }
    __name(intStringify, "intStringify");
    var intOct = {
      identify: /* @__PURE__ */ __name((value2) => intIdentify(value2) && value2 >= 0, "identify"),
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
      identify: /* @__PURE__ */ __name((value2) => intIdentify(value2) && value2 >= 0, "identify"),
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
    function intIdentify(value2) {
      return typeof value2 === "bigint" || Number.isInteger(value2);
    }
    __name(intIdentify, "intIdentify");
    var stringifyJSON = /* @__PURE__ */ __name(({ value: value2 }) => JSON.stringify(value2), "stringifyJSON");
    var jsonScalars = [
      {
        identify: /* @__PURE__ */ __name((value2) => typeof value2 === "string", "identify"),
        default: true,
        tag: "tag:yaml.org,2002:str",
        resolve: /* @__PURE__ */ __name((str) => str, "resolve"),
        stringify: stringifyJSON
      },
      {
        identify: /* @__PURE__ */ __name((value2) => value2 == null, "identify"),
        createNode: /* @__PURE__ */ __name(() => new Scalar.Scalar(null), "createNode"),
        default: true,
        tag: "tag:yaml.org,2002:null",
        test: /^null$/,
        resolve: /* @__PURE__ */ __name(() => null, "resolve"),
        stringify: stringifyJSON
      },
      {
        identify: /* @__PURE__ */ __name((value2) => typeof value2 === "boolean", "identify"),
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
        stringify: /* @__PURE__ */ __name(({ value: value2 }) => intIdentify(value2) ? value2.toString() : JSON.stringify(value2), "stringify")
      },
      {
        identify: /* @__PURE__ */ __name((value2) => typeof value2 === "number", "identify"),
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
      identify: /* @__PURE__ */ __name((value2) => value2 instanceof Uint8Array, "identify"),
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
      stringify({ comment, type, value: value2 }, ctx, onComment, onChompKeep) {
        if (!value2)
          return "";
        const buf = value2;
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
      const pairs3 = new YAMLSeq2.YAMLSeq(schema);
      pairs3.tag = "tag:yaml.org,2002:pairs";
      let i = 0;
      if (iterable && Symbol.iterator in Object(iterable))
        for (let it of iterable) {
          if (typeof replacer === "function")
            it = replacer.call(iterable, String(i++), it);
          let key, value2;
          if (Array.isArray(it)) {
            if (it.length === 2) {
              key = it[0];
              value2 = it[1];
            } else
              throw new TypeError(`Expected [key, value] tuple: ${it}`);
          } else if (it && it instanceof Object) {
            const keys = Object.keys(it);
            if (keys.length === 1) {
              key = keys[0];
              value2 = it[key];
            } else {
              throw new TypeError(`Expected tuple with one key, not ${keys.length} keys`);
            }
          } else {
            key = it;
          }
          pairs3.items.push(Pair.createPair(key, value2, ctx));
        }
      return pairs3;
    }
    __name(createPairs, "createPairs");
    var pairs2 = {
      collection: "seq",
      default: false,
      tag: "tag:yaml.org,2002:pairs",
      resolve: resolvePairs,
      createNode: createPairs
    };
    exports.createPairs = createPairs;
    exports.pairs = pairs2;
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
    var pairs2 = require_pairs();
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
          let key, value2;
          if (identity.isPair(pair)) {
            key = toJS.toJS(pair.key, "", ctx);
            value2 = toJS.toJS(pair.value, key, ctx);
          } else {
            key = toJS.toJS(pair, "", ctx);
          }
          if (map2.has(key))
            throw new Error("Ordered maps must not include duplicate keys");
          map2.set(key, value2);
        }
        return map2;
      }
      static from(schema, iterable, ctx) {
        const pairs$1 = pairs2.createPairs(schema, iterable, ctx);
        const omap2 = new this();
        omap2.items = pairs$1.items;
        return omap2;
      }
    };
    YAMLOMap.tag = "tag:yaml.org,2002:omap";
    var omap = {
      collection: "seq",
      identify: /* @__PURE__ */ __name((value2) => value2 instanceof Map, "identify"),
      nodeClass: YAMLOMap,
      default: false,
      tag: "tag:yaml.org,2002:omap",
      resolve(seq, onError) {
        const pairs$1 = pairs2.resolvePairs(seq, onError);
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
    function boolStringify({ value: value2, source }, ctx) {
      const boolObj = value2 ? trueTag : falseTag;
      if (source && boolObj.test.test(source))
        return source;
      return value2 ? ctx.options.trueStr : ctx.options.falseStr;
    }
    __name(boolStringify, "boolStringify");
    var trueTag = {
      identify: /* @__PURE__ */ __name((value2) => value2 === true, "identify"),
      default: true,
      tag: "tag:yaml.org,2002:bool",
      test: /^(?:Y|y|[Yy]es|YES|[Tt]rue|TRUE|[Oo]n|ON)$/,
      resolve: /* @__PURE__ */ __name(() => new Scalar.Scalar(true), "resolve"),
      stringify: boolStringify
    };
    var falseTag = {
      identify: /* @__PURE__ */ __name((value2) => value2 === false, "identify"),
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
      identify: /* @__PURE__ */ __name((value2) => typeof value2 === "number", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
      resolve: /* @__PURE__ */ __name((str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY, "resolve"),
      stringify: stringifyNumber.stringifyNumber
    };
    var floatExp = {
      identify: /* @__PURE__ */ __name((value2) => typeof value2 === "number", "identify"),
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
      identify: /* @__PURE__ */ __name((value2) => typeof value2 === "number", "identify"),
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
    var intIdentify = /* @__PURE__ */ __name((value2) => typeof value2 === "bigint" || Number.isInteger(value2), "intIdentify");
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
      const { value: value2 } = node;
      if (intIdentify(value2)) {
        const str = value2.toString(radix);
        return value2 < 0 ? "-" + prefix + str.substr(1) : prefix + str;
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
      set(key, value2) {
        if (typeof value2 !== "boolean")
          throw new Error(`Expected boolean value for set(key, value) in a YAML set, not ${typeof value2}`);
        const prev = YAMLMap2.findPair(this.items, key);
        if (prev && !value2) {
          this.items.splice(this.items.indexOf(prev), 1);
        } else if (!prev && value2) {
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
          for (let value2 of iterable) {
            if (typeof replacer === "function")
              value2 = replacer.call(iterable, value2, value2);
            set2.items.push(Pair.createPair(value2, null, ctx));
          }
        return set2;
      }
    };
    YAMLSet.tag = "tag:yaml.org,2002:set";
    var set = {
      collection: "map",
      identify: /* @__PURE__ */ __name((value2) => value2 instanceof Set, "identify"),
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
      let { value: value2 } = node;
      let num = /* @__PURE__ */ __name((n) => n, "num");
      if (typeof value2 === "bigint")
        num = /* @__PURE__ */ __name((n) => BigInt(n), "num");
      else if (isNaN(value2) || !isFinite(value2))
        return stringifyNumber.stringifyNumber(node);
      let sign = "";
      if (value2 < 0) {
        sign = "-";
        value2 *= num(-1);
      }
      const _60 = num(60);
      const parts = [value2 % _60];
      if (value2 < 60) {
        parts.unshift(0);
      } else {
        value2 = (value2 - parts[0]) / _60;
        parts.unshift(value2 % _60);
        if (value2 >= 60) {
          value2 = (value2 - parts[0]) / _60;
          parts.unshift(value2);
        }
      }
      return sign + parts.map((n) => String(n).padStart(2, "0")).join(":").replace(/000000\d*$/, "");
    }
    __name(stringifySexagesimal, "stringifySexagesimal");
    var intTime = {
      identify: /* @__PURE__ */ __name((value2) => typeof value2 === "bigint" || Number.isInteger(value2), "identify"),
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "TIME",
      test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+$/,
      resolve: /* @__PURE__ */ __name((str, _onError, { intAsBigInt }) => parseSexagesimal(str, intAsBigInt), "resolve"),
      stringify: stringifySexagesimal
    };
    var floatTime = {
      identify: /* @__PURE__ */ __name((value2) => typeof value2 === "number", "identify"),
      default: true,
      tag: "tag:yaml.org,2002:float",
      format: "TIME",
      test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*$/,
      resolve: /* @__PURE__ */ __name((str) => parseSexagesimal(str, false), "resolve"),
      stringify: stringifySexagesimal
    };
    var timestamp = {
      identify: /* @__PURE__ */ __name((value2) => value2 instanceof Date, "identify"),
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
      stringify: /* @__PURE__ */ __name(({ value: value2 }) => value2?.toISOString().replace(/(T00:00:00)?\.000Z$/, "") ?? "", "stringify")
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
    var pairs2 = require_pairs();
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
      pairs2.pairs,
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
    var pairs2 = require_pairs();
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
      pairs: pairs2.pairs,
      seq: seq.seq,
      set: set.set,
      timestamp: timestamp.timestamp
    };
    var coreKnownTags = {
      "tag:yaml.org,2002:binary": binary.binary,
      "tag:yaml.org,2002:merge": merge.merge,
      "tag:yaml.org,2002:omap": omap.omap,
      "tag:yaml.org,2002:pairs": pairs2.pairs,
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
      constructor(value2, replacer, options) {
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
        this.contents = value2 === void 0 ? null : this.createNode(value2, _replacer, options);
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
      add(value2) {
        if (assertCollection(this.contents))
          this.contents.add(value2);
      }
      /** Adds a value to the document. */
      addIn(path8, value2) {
        if (assertCollection(this.contents))
          this.contents.addIn(path8, value2);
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
      createNode(value2, replacer, options) {
        let _replacer = void 0;
        if (typeof replacer === "function") {
          value2 = replacer.call({ "": value2 }, "", value2);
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
        const node = createNode.createNode(value2, tag, ctx);
        if (flow && identity.isCollection(node))
          node.flow = true;
        setAnchors();
        return node;
      }
      /**
       * Convert a key and a value into a `Pair` using the current schema,
       * recursively wrapping all values as `Scalar` or `Collection` nodes.
       */
      createPair(key, value2, options = {}) {
        const k = this.createNode(key, null, options);
        const v = this.createNode(value2, null, options);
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
      deleteIn(path8) {
        if (Collection.isEmptyPath(path8)) {
          if (this.contents == null)
            return false;
          this.contents = null;
          return true;
        }
        return assertCollection(this.contents) ? this.contents.deleteIn(path8) : false;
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
      getIn(path8, keepScalar) {
        if (Collection.isEmptyPath(path8))
          return !keepScalar && identity.isScalar(this.contents) ? this.contents.value : this.contents;
        return identity.isCollection(this.contents) ? this.contents.getIn(path8, keepScalar) : void 0;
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
      hasIn(path8) {
        if (Collection.isEmptyPath(path8))
          return this.contents !== void 0;
        return identity.isCollection(this.contents) ? this.contents.hasIn(path8) : false;
      }
      /**
       * Sets a value in this document. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       */
      set(key, value2) {
        if (this.contents == null) {
          this.contents = Collection.collectionFromPath(this.schema, [key], value2);
        } else if (assertCollection(this.contents)) {
          this.contents.set(key, value2);
        }
      }
      /**
       * Sets a value in this document. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       */
      setIn(path8, value2) {
        if (Collection.isEmptyPath(path8)) {
          this.contents = value2;
        } else if (this.contents == null) {
          this.contents = Collection.collectionFromPath(this.schema, Array.from(path8), value2);
        } else if (assertCollection(this.contents)) {
          this.contents.setIn(path8, value2);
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
      constructor(name, pos, code2, message) {
        super();
        this.name = name;
        this.code = code2;
        this.message = message;
        this.pos = pos;
      }
    };
    var YAMLParseError = class extends YAMLError {
      static {
        __name(this, "YAMLParseError");
      }
      constructor(pos, code2, message) {
        super("YAMLParseError", pos, code2, message);
      }
    };
    var YAMLWarning = class extends YAMLError {
      static {
        __name(this, "YAMLWarning");
      }
      constructor(pos, code2, message) {
        super("YAMLWarning", pos, code2, message);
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
        const { start, key, sep, value: value2 } = collItem;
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
          next: value2,
          offset: keyNode.range[2],
          onError,
          parentIndent: bm.indent,
          startOnNewline: !key || key.type === "block-scalar"
        });
        offset = valueProps.end;
        if (valueProps.found) {
          if (implicitKey) {
            if (value2?.type === "block-map" && !valueProps.hasNewline)
              onError(offset, "BLOCK_AS_IMPLICIT_KEY", "Nested mappings are not allowed in compact mappings");
            if (ctx.options.strict && keyProps.start < valueProps.found.offset - 1024)
              onError(keyNode.range, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit block mapping key");
          }
          const valueNode = value2 ? composeNode(ctx, value2, valueProps, onError) : composeEmptyNode(ctx, offset, sep, null, valueProps, onError);
          if (ctx.schema.compat)
            utilFlowIndentCheck.flowIndentCheck(bm.indent, value2, onError);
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
      for (const { start, value: value2 } of bs.items) {
        const props = resolveProps.resolveProps(start, {
          indicator: "seq-item-ind",
          next: value2,
          offset,
          onError,
          parentIndent: bs.indent,
          startOnNewline: true
        });
        if (!props.found) {
          if (props.anchor || props.tag || value2) {
            if (value2?.type === "block-seq")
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
        const node = value2 ? composeNode(ctx, value2, props, onError) : composeEmptyNode(ctx, props.end, start, null, props, onError);
        if (ctx.schema.compat)
          utilFlowIndentCheck.flowIndentCheck(bs.indent, value2, onError);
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
      const isMap7 = fc.start.source === "{";
      const fcName = isMap7 ? "flow map" : "flow sequence";
      const NodeClass = tag?.nodeClass ?? (isMap7 ? YAMLMap2.YAMLMap : YAMLSeq2.YAMLSeq);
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
        const { start, key, sep, value: value2 } = collItem;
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
          if (!props.anchor && !props.tag && !sep && !value2) {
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
          if (!isMap7 && ctx.options.strict && utilContainsNewline.containsNewline(key))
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
        if (!isMap7 && !sep && !props.found) {
          const valueNode = value2 ? composeNode(ctx, value2, props, onError) : composeEmptyNode(ctx, props.end, sep, null, props, onError);
          coll.items.push(valueNode);
          offset = valueNode.range[2];
          if (isBlock(value2))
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
            next: value2,
            offset: keyNode.range[2],
            onError,
            parentIndent: fc.indent,
            startOnNewline: false
          });
          if (valueProps.found) {
            if (!isMap7 && !props.found && ctx.options.strict) {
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
          } else if (value2) {
            if ("source" in value2 && value2.source?.[0] === ":")
              onError(value2, "MISSING_CHAR", `Missing space after : in ${fcName}`);
            else
              onError(valueProps.start, "MISSING_CHAR", `Missing , or : between ${fcName} items`);
          }
          const valueNode = value2 ? composeNode(ctx, value2, valueProps, onError) : valueProps.found ? composeEmptyNode(ctx, valueProps.end, sep, null, valueProps, onError) : null;
          if (valueNode) {
            if (isBlock(value2))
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
          if (isMap7) {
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
      const expectedEnd = isMap7 ? "}" : "]";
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
        const value3 = header.chomp === "+" && lines.length > 0 ? "\n".repeat(Math.max(1, lines.length - 1)) : "";
        let end2 = start + header.length;
        if (scalar.source)
          end2 += scalar.source.length;
        return { value: value3, type, comment: header.comment, range: [start, end2, end2] };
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
      let value2 = "";
      let sep = "";
      let prevMoreIndented = false;
      for (let i = 0; i < contentStart; ++i)
        value2 += lines[i][0].slice(trimIndent) + "\n";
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
          value2 += sep + indent.slice(trimIndent) + content;
          sep = "\n";
        } else if (indent.length > trimIndent || content[0] === "	") {
          if (sep === " ")
            sep = "\n";
          else if (!prevMoreIndented && sep === "\n")
            sep = "\n\n";
          value2 += sep + indent.slice(trimIndent) + content;
          sep = "\n";
          prevMoreIndented = true;
        } else if (content === "") {
          if (sep === "\n")
            value2 += "\n";
          else
            sep = "\n";
        } else {
          value2 += sep + content;
          sep = " ";
          prevMoreIndented = false;
        }
      }
      switch (header.chomp) {
        case "-":
          break;
        case "+":
          for (let i = chompStart; i < lines.length; ++i)
            value2 += "\n" + lines[i][0].slice(trimIndent);
          if (value2[value2.length - 1] !== "\n")
            value2 += "\n";
          break;
        default:
          value2 += "\n";
      }
      const end = start + header.length + scalar.source.length;
      return { value: value2, type, comment: header.comment, range: [start, end, end] };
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
      let value2;
      const _onError = /* @__PURE__ */ __name((rel, code2, msg) => onError(offset + rel, code2, msg), "_onError");
      switch (type) {
        case "scalar":
          _type = Scalar.Scalar.PLAIN;
          value2 = plainValue(source, _onError);
          break;
        case "single-quoted-scalar":
          _type = Scalar.Scalar.QUOTE_SINGLE;
          value2 = singleQuotedValue(source, _onError);
          break;
        case "double-quoted-scalar":
          _type = Scalar.Scalar.QUOTE_DOUBLE;
          value2 = doubleQuotedValue(source, _onError);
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
        value: value2,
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
      const code2 = ok ? parseInt(cc, 16) : NaN;
      try {
        return String.fromCodePoint(code2);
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
      const { value: value2, type, comment, range } = token.type === "block-scalar" ? resolveBlockScalar.resolveBlockScalar(ctx, token, onError) : resolveFlowScalar.resolveFlowScalar(token, ctx.options.strict, onError);
      const tagName = tagToken ? ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg)) : null;
      let tag;
      if (ctx.options.stringKeys && ctx.atKey) {
        tag = ctx.schema[identity.SCALAR];
      } else if (tagName)
        tag = findScalarTagByName(ctx.schema, value2, tagName, tagToken, onError);
      else if (token.type === "scalar")
        tag = findScalarTagByTest(ctx, value2, token, onError);
      else
        tag = ctx.schema[identity.SCALAR];
      let scalar;
      try {
        const res = tag.resolve(value2, (msg) => onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg), ctx.options);
        scalar = identity.isScalar(res) ? res : new Scalar.Scalar(res);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg);
        scalar = new Scalar.Scalar(value2);
      }
      scalar.range = range;
      scalar.source = value2;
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
    function findScalarTagByName(schema, value2, tagName, tagToken, onError) {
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
        if (tag.test?.test(value2))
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
    function findScalarTagByTest({ atKey, directives, schema }, value2, token, onError) {
      const tag = schema.tags.find((tag2) => (tag2.default === true || atKey && tag2.default === "key") && tag2.test?.test(value2)) || schema[identity.SCALAR];
      if (schema.compat) {
        const compat = schema.compat.find((tag2) => tag2.default && tag2.test?.test(value2)) ?? schema[identity.SCALAR];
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
    function composeDoc(options, directives, { offset, start, value: value2, end }, onError) {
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
        next: value2 ?? end?.[0],
        offset,
        onError,
        parentIndent: 0,
        startOnNewline: true
      });
      if (props.found) {
        doc.directives.docStart = true;
        if (value2 && (value2.type === "block-map" || value2.type === "block-seq") && !props.hasNewline)
          onError(props.end, "MISSING_CHAR", "Block collection cannot start on same line with directives-end marker");
      }
      doc.contents = value2 ? composeNode.composeNode(ctx, value2, props, onError) : composeNode.composeEmptyNode(ctx, props.end, start, null, props, onError);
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
        this.onError = (source, code2, message, warning) => {
          const pos = getErrorPos(source);
          if (warning)
            this.warnings.push(new errors.YAMLWarning(pos, code2, message));
          else
            this.errors.push(new errors.YAMLParseError(pos, code2, message));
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
        const _onError = /* @__PURE__ */ __name((pos, code2, message) => {
          const offset = typeof pos === "number" ? pos : Array.isArray(pos) ? pos[0] : pos.offset;
          if (onError)
            onError(offset, code2, message);
          else
            throw new errors.YAMLParseError([offset, offset + 1], code2, message);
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
    function createScalarToken(value2, context) {
      const { implicitKey = false, indent, inFlow = false, offset = -1, type = "PLAIN" } = context;
      const source = stringifyString.stringifyString({ type, value: value2 }, {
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
          const head2 = source.substring(0, he);
          const body = source.substring(he + 1) + "\n";
          const props = [
            { type: "block-scalar-header", offset, indent, source: head2 }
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
    function setScalarValue(token, value2, context = {}) {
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
      const source = stringifyString.stringifyString({ type, value: value2 }, {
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
      const head2 = source.substring(0, he);
      const body = source.substring(he + 1) + "\n";
      if (token.type === "block-scalar") {
        const header = token.props[0];
        if (header.type !== "block-scalar-header")
          throw new Error("Invalid block scalar header");
        header.source = head2;
        token.source = body;
      } else {
        const { offset } = token;
        const indent = "indent" in token ? token.indent : -1;
        const props = [
          { type: "block-scalar-header", offset, indent, source: head2 }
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
    function stringifyItem({ start, key, sep, value: value2 }) {
      let res = "";
      for (const st of start)
        res += st.source;
      if (key)
        res += stringifyToken(key);
      if (sep)
        for (const st of sep)
          res += st.source;
      if (value2)
        res += stringifyToken(value2);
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
    visit.itemAtPath = (cst, path8) => {
      let item = cst;
      for (const [field, index] of path8) {
        const tok = item?.[field];
        if (tok && "items" in tok) {
          item = tok.items[index];
        } else
          return void 0;
      }
      return item;
    };
    visit.parentCollection = (cst, path8) => {
      const parent = visit.itemAtPath(cst, path8.slice(0, -1));
      const field = path8[path8.length - 1][0];
      const coll = parent?.[field];
      if (coll && "items" in coll)
        return coll;
      throw new Error("Parent collection not found");
    };
    function _visit(path8, item, visitor) {
      let ctrl = visitor(item, path8);
      if (typeof ctrl === "symbol")
        return ctrl;
      for (const field of ["key", "value"]) {
        const token = item[field];
        if (token && "items" in token) {
          for (let i = 0; i < token.items.length; ++i) {
            const ci = _visit(Object.freeze(path8.concat([[field, i]])), token.items[i], visitor);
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
            ctrl = ctrl(item, path8);
        }
      }
      return typeof ctrl === "function" ? ctrl(item, path8) : ctrl;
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
    var isScalar3 = /* @__PURE__ */ __name((token) => !!token && (token.type === "scalar" || token.type === "single-quoted-scalar" || token.type === "double-quoted-scalar" || token.type === "block-scalar"), "isScalar");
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
    exports.isScalar = isScalar3;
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
var require_parser = __commonJS({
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
    var parser = require_parser();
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
    function parseDocument5(source, options = {}) {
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
    __name(parseDocument5, "parseDocument");
    function parse4(src, reviver, options) {
      let _reviver = void 0;
      if (typeof reviver === "function") {
        _reviver = reviver;
      } else if (options === void 0 && reviver && typeof reviver === "object") {
        options = reviver;
      }
      const doc = parseDocument5(src, options);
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
    __name(parse4, "parse");
    function stringify(value2, replacer, options) {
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
      if (value2 === void 0) {
        const { keepUndefined } = options ?? replacer ?? {};
        if (!keepUndefined)
          return void 0;
      }
      if (identity.isDocument(value2) && !_replacer)
        return value2.toString(options);
      return new Document2.Document(value2, _replacer, options).toString(options);
    }
    __name(stringify, "stringify");
    exports.parse = parse4;
    exports.parseAllDocuments = parseAllDocuments;
    exports.parseDocument = parseDocument5;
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
    var parser = require_parser();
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

// extensions/github/index.ts
import { DatabaseSync } from "node:sqlite";

// src/shared/extension-channel.ts
var MAX_CHANNEL_PAYLOAD = 64 * 1024;

// src/shared/format.ts
var TEXT_FORMATS = ["plain", "markdown", "html"];
var CUSTOM_EMOJI_ID = /^[0-9]{1,20}$/;
var EMOJI_URL = /^tg:\/\/emoji\?id=(.*)$/i;
var FormatError = class extends Error {
  static {
    __name(this, "FormatError");
  }
  name = "FormatError";
};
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
__name(formatText, "formatText");
var SAFE_URL = /^(https?:\/\/|tg:\/\/|mailto:)[^\s]+$/i;
var MARKERS = [
  { open: "**", type: "bold" },
  { open: "~~", type: "strikethrough" },
  { open: "||", type: "spoiler" },
  { open: "__", type: "italic" },
  { open: "*", type: "italic" },
  { open: "_", type: "italic" }
];
var Builder = class {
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
function parseMarkdown(source) {
  const out = new Builder();
  const lines = source.split("\n");
  let i = 0;
  let pending = [];
  const flushText = /* @__PURE__ */ __name(() => {
    if (pending.length > 0) {
      inline(pending.join("\n"), out);
      pending = [];
    }
  }, "flushText");
  const newlineBefore = /* @__PURE__ */ __name(() => {
    if (out.text !== "" || pending.length > 0) {
      out.text += "\n";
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
        const start = out.text.length;
        out.text += lines.slice(i + 1, close).join("\n");
        out.add("pre", start, fence[1] ? { language: fence[1] } : {});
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
      const start = out.text.length;
      inline(quoted.join("\n"), out);
      out.add("blockquote", start);
      continue;
    }
    if (pending.length === 0 && out.text !== "") {
      out.text += "\n";
    }
    pending.push(bullet(line));
    i++;
  }
  flushText();
  return out.result();
}
__name(parseMarkdown, "parseMarkdown");
function bullet(line) {
  return line.replace(/^(\s*)[-*+] (?=\S)/, "$1\u2022 ");
}
__name(bullet, "bullet");
function inline(source, out) {
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    if (char === "\\" && i + 1 < source.length) {
      out.text += source[i + 1];
      i += 2;
      continue;
    }
    if (char === "`") {
      const close = source.indexOf("`", i + 1);
      if (close > i + 1) {
        const start = out.text.length;
        out.text += source.slice(i + 1, close);
        out.add("code", start);
        i = close + 1;
        continue;
      }
    }
    if (char === "!" && source[i + 1] === "[") {
      const link = linkAt(source, i + 1);
      const id = link === void 0 ? void 0 : EMOJI_URL.exec(link.url)?.[1];
      if (link !== void 0 && id !== void 0 && CUSTOM_EMOJI_ID.test(id)) {
        const start = out.text.length;
        out.text += link.label;
        out.add("custom_emoji", start, { custom_emoji_id: id });
        i = link.end;
        continue;
      }
    }
    if (char === "[") {
      const link = linkAt(source, i);
      if (link !== void 0 && !EMOJI_URL.test(link.url)) {
        const start = out.text.length;
        inline(link.label, out);
        out.add("text_link", start, { url: link.url });
        i = link.end;
        continue;
      }
    }
    const marker = MARKERS.find((m) => source.startsWith(m.open, i));
    if (marker !== void 0) {
      const close = closingMarker(source, i + marker.open.length, marker.open);
      if (close !== -1) {
        const start = out.text.length;
        inline(source.slice(i + marker.open.length, close), out);
        out.add(marker.type, start);
        i = close + marker.open.length;
        continue;
      }
    }
    out.text += char;
    i++;
  }
}
__name(inline, "inline");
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
__name(closingMarker, "closingMarker");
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
__name(linkAt, "linkAt");
var SIMPLE_TAGS = {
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
var NAMED_REFS = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
function parseHtml(source) {
  const out = new Builder();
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
      out.text += ref;
      i = end2 + 1;
      continue;
    }
    if (char !== "<") {
      out.text += char;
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
      const open3 = stack.pop();
      if (open3 === void 0 || open3.name !== name2) {
        throw new FormatError(`</${name2}> does not close the open tag`);
      }
      if (open3.type === "") {
        continue;
      }
      if (!(open3.name === "code" && stack.at(-1)?.name === "pre" && open3.extra.language)) {
        out.add(open3.type, open3.start, open3.extra);
      } else {
        stack.at(-1).extra.language = open3.extra.language;
      }
      continue;
    }
    const match = /^([a-z][a-z0-9-]*)\s*(.*?)\s*(\/?)$/is.exec(tag);
    if (match === null) {
      throw new FormatError(`<${tag}> is not a tag`);
    }
    const name = match[1].toLowerCase();
    if (name === "br") {
      out.text += "\n";
      continue;
    }
    const attributes = parseAttributes(match[2]);
    const opened = openTag(name, attributes, out.text.length);
    if (opened.type === "") {
      dropped.add(opened.note ?? `<${name}>`);
      if (match[3] === "/" || VOID_TAGS.has(name)) {
        continue;
      }
    }
    stack.push(opened);
  }
  const unclosed = stack.filter((open3) => open3.type !== "");
  if (unclosed.length > 0) {
    throw new FormatError(`<${unclosed.at(-1).name}> is never closed`);
  }
  const result = out.result();
  return dropped.size === 0 ? result : { ...result, dropped: [...dropped] };
}
__name(parseHtml, "parseHtml");
var VOID_TAGS = /* @__PURE__ */ new Set(["hr", "img", "input", "meta", "link", "wbr"]);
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
__name(openTag, "openTag");
function parseAttributes(source) {
  const attributes = {};
  const pattern = /([a-z-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/gi;
  for (const match of source.matchAll(pattern)) {
    const value2 = match[2] ?? match[3] ?? match[4] ?? "";
    attributes[match[1].toLowerCase()] = decodeAll(value2);
  }
  return attributes;
}
__name(parseAttributes, "parseAttributes");
function decodeRef(ref) {
  if (ref.startsWith("#x") || ref.startsWith("#X")) {
    const code2 = Number.parseInt(ref.slice(2), 16);
    return Number.isFinite(code2) && code2 > 0 && code2 <= 1114111 ? String.fromCodePoint(code2) : void 0;
  }
  if (ref.startsWith("#")) {
    const code2 = Number.parseInt(ref.slice(1), 10);
    return Number.isFinite(code2) && code2 > 0 && code2 <= 1114111 ? String.fromCodePoint(code2) : void 0;
  }
  return NAMED_REFS[ref];
}
__name(decodeRef, "decodeRef");
function decodeAll(value2) {
  return value2.replace(/&([#a-zA-Z0-9]+);/g, (whole, ref) => decodeRef(ref) ?? whole);
}
__name(decodeAll, "decodeAll");

// src/switchboard/form-engine.ts
function pairs(items) {
  const rows = [];
  for (let index = 0; index < items.length; index += 2) {
    rows.push(items.slice(index, index + 2));
  }
  return rows;
}
__name(pairs, "pairs");
var FORM_PAGE = 8;
function pageOf(items, page2) {
  const pages = Math.max(1, Math.ceil(items.length / FORM_PAGE));
  const at = Math.min(Math.max(0, page2), pages - 1);
  return { items: items.slice(at * FORM_PAGE, at * FORM_PAGE + FORM_PAGE), page: at, pages };
}
__name(pageOf, "pageOf");
function pager(page2, pages, more, go) {
  const row = [];
  if (page2 > 0) {
    row.push({ text: "\u2039", run: /* @__PURE__ */ __name((ctx) => go(page2 - 1, ctx), "run") });
  }
  if (page2 > 0 || more) {
    row.push({
      text: pages === void 0 ? `${page2 + 1}` : `${page2 + 1}/${pages}`,
      toast: pages === void 0 ? `Page ${page2 + 1}` : `Page ${page2 + 1} of ${pages}`
    });
  }
  if (more) {
    row.push({ text: "\u203A", run: /* @__PURE__ */ __name((ctx) => go(page2 + 1, ctx), "run") });
  }
  return row;
}
__name(pager, "pager");
function pagedRows(buttons, paging) {
  return [...pairs(buttons), ...paging.length > 0 ? [paging] : []];
}
__name(pagedRows, "pagedRows");
var escapeHtml = /* @__PURE__ */ __name((value2) => value2.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"), "escapeHtml");

// src/extension-sdk/index.ts
var SettingsRefusal = class extends Error {
  static {
    __name(this, "SettingsRefusal");
  }
  name = "SettingsRefusal";
};
var HELPER_SHOWN_DATA = 32 * 1024;
var MUTE_MAX_MS = 366 * 24 * 60 * 60 * 1e3;
function defineExtension(definition) {
  return definition;
}
__name(defineExtension, "defineExtension");

// src/shared/ndjson.ts
var DEFAULT_MAX_LINE_LENGTH = 1024 * 1024;

// src/shared/watch.ts
var GITHUB_EVENTS = [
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
var DEFAULT_GITHUB_EVENTS = GITHUB_EVENTS.filter(
  (name) => name !== "release-published"
);
function githubEventName(kind, action) {
  return action === "ready" ? "pr-ready-for-review" : `${kind}-${action}`;
}
__name(githubEventName, "githubEventName");
function watchForEvent(watch, name) {
  return watch.byEvent?.[name] ?? watch;
}
__name(watchForEvent, "watchForEvent");
function wantsApproveButton(watch, event) {
  return watch.approveButton !== void 0 && event.kind === "pr" && event.state === "open" && event.draft !== true && (event.action === "opened" || event.action === "ready");
}
__name(wantsApproveButton, "wantsApproveButton");
var DEFAULT_WATCH_INTERVAL_MS = 5 * 60 * 1e3;
var MIN_WATCH_INTERVAL_MS = 60 * 1e3;
var GITHUB_ANONYMOUS_LIMIT_PER_HOUR = 60;
var DEFAULT_GITHUB_BUDGET_PER_HOUR = 50;
var MAX_QUEUED_WATCH_EVENTS = 100;
var MAX_WATCHED_EVENT_LENGTH = Math.floor(
  DEFAULT_MAX_LINE_LENGTH / (MAX_QUEUED_WATCH_EVENTS + 1)
);
function isPolled(watch) {
  return watch.source !== "webhook";
}
__name(isPolled, "isPolled");
function watchesReleases(watch) {
  return watch.events.includes("release-published");
}
__name(watchesReleases, "watchesReleases");
function watchesItems(watch) {
  return watch.events.some((name) => name !== "release-published");
}
__name(watchesItems, "watchesItems");
function githubRequestsPerHour(config) {
  const perPoll = config.repos.filter(isPolled).reduce(
    (sum, watch) => sum + (watchesItems(watch) ? 1 : 0) + (watchesReleases(watch) ? 1 : 0),
    0
  );
  return perPoll * (36e5 / config.intervalMs);
}
__name(githubRequestsPerHour, "githubRequestsPerHour");
var WATCH_PLACEHOLDERS = [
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
var DEFAULT_WATCH_TEXT = "{icon} {repo}#{number} {kind} {action}: {title} ({author})\n{url}";
var DEFAULT_RELEASE_TEXT = "{icon} {repo} {tag} released: {title} ({author})\n{url}";
function watchTextFor(watch, event) {
  return event.kind === "release" && watch.text === DEFAULT_WATCH_TEXT ? DEFAULT_RELEASE_TEXT : watch.text;
}
__name(watchTextFor, "watchTextFor");
var ICONS = {
  "issue-opened": "\u{1F195}",
  "issue-closed": "\u2705",
  "issue-reopened": "\u{1F504}",
  "pr-opened": "\u{1F500}",
  "pr-closed": "\u{1F6AB}",
  "pr-merged": "\u{1F7E3}",
  "pr-reopened": "\u{1F504}",
  "pr-ready-for-review": "\u{1F440}",
  "release-published": "\u{1F680}"
};
function watchValues(event) {
  const name = githubEventName(event.kind, event.action);
  const icon = name === "issue-closed" && event.stateReason === "not_planned" ? "\u{1F5D1}" : ICONS[name] ?? "\u2022";
  return {
    icon,
    repo: event.repo,
    number: String(event.number),
    kind: event.kind === "pr" ? "PR" : event.kind,
    action: event.action === "ready" ? "ready for review" : event.action,
    title: event.title,
    author: event.author ?? "unknown",
    state: event.state,
    reason: event.stateReason?.replaceAll("_", " ") ?? "",
    labels: event.labels.join(", "),
    url: event.url,
    tag: event.tag ?? ""
  };
}
__name(watchValues, "watchValues");
function describeRepoWatch(watch, intervalMs) {
  const events = watch.events.length === GITHUB_EVENTS.length ? "all events" : sameEvents(watch.events, DEFAULT_GITHUB_EVENTS) ? "issue and PR events" : watch.events.join(", ");
  const how = isPolled(watch) ? `every ${Math.round(intervalMs / 6e4)} min` : "by webhook";
  const own = Object.entries(watch.byEvent ?? {}).map(
    ([name, routed]) => `; ${name} \u2192 ${describeRoute(routed)}`
  );
  return `github ${watch.repo} \u2192 ${describeRoute(watch)}, ${events}, ${how}${own.join("")}`;
}
__name(describeRepoWatch, "describeRepoWatch");
function describeRoute(watch) {
  const where = watch.chat === void 0 ? "" : ` in ${watch.chat}${watch.topic !== void 0 ? ` topic ${watch.topic}` : ""}`;
  const target = watch.route === "deterministic" ? "" : watch.session !== void 0 ? ` (session ${watch.session})` : watch.role !== void 0 ? ` (role ${watch.role})` : "";
  return `${watch.route}${target}${where}`;
}
__name(describeRoute, "describeRoute");
function sameEvents(a, b) {
  return a.length === b.length && b.every((name) => a.includes(name));
}
__name(sameEvents, "sameEvents");

// extensions/github/access.ts
function canMintTokens(app) {
  return app.keyFile !== void 0 && app.appId !== void 0;
}
__name(canMintTokens, "canMintTokens");
function signInOnly(name) {
  return `the GitHub App ${name} is sign-in only (its entry in extensions.github.apps has no key): people sign in through it, and it mints no installation tokens`;
}
__name(signInOnly, "signInOnly");
var GITHUB_USER_ACTIONS = ["approve", "comment"];
var GITHUB_USER_COMMENT_MAX = 1e3;
var NO_GITHUB_ACCESS = "no GitHub access yet: give the bot a token (/github_token sends the owner a private link to enter it) or a GitHub App (/github_app creates one), or set token-env, token-file or token-command in extensions.github and reload the config";
function hasGithubAccess(access2) {
  return access2 !== void 0 && (access2.token !== void 0 || access2.apps.some(canMintTokens));
}
__name(hasGithubAccess, "hasGithubAccess");
var GITHUB_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}$/;
var DEFAULT_TOKEN_TTL_MINUTES = 50;
var KEYS = [
  "apps",
  "token-env",
  "token-file",
  "token-command",
  "token-ttl-minutes",
  "repos",
  "user-auth",
  "slug"
];
var USER_AUTH_KEYS = ["key-file", "actions", "comments", "client-id", "client-secret-file"];
var APP_KEYS = [
  "name",
  "app-id",
  "key",
  "client-id",
  "client-secret-file",
  "webhook-secret-file"
];
var APP_NAME = /^[a-z0-9][a-z0-9-]{0,38}$/;
var CLIENT_ID = /^[A-Za-z0-9.]{8,64}$/;
var LEGACY_SIGN_IN_APP = "user-auth";
function parseGithubAccess(value2, where, resolvePath2) {
  if (value2 === null || typeof value2 !== "object" || Array.isArray(value2)) {
    throw new Error(`${where} must be a map`);
  }
  const map2 = value2;
  for (const key of Object.keys(map2)) {
    if (key === "app") {
      throw new Error(
        `${where}.app: the bot's GitHub Apps are listed in ${where}.apps ({name, app-id, key} each, or {name, client-id, client-secret-file} for a sign-in-only App)`
      );
    }
    if (!KEYS.includes(key)) {
      throw new Error(`${where}: unknown ${key} (${KEYS.join(", ")})`);
    }
  }
  const given = ["token-env", "token-file", "token-command"].filter(
    (key) => map2[key] !== void 0 && map2[key] !== null
  );
  const apps = parseApps(map2.apps, `${where}.apps`, resolvePath2);
  if (given.length > 1) {
    throw new Error(`${where} takes one of token-env, token-file or token-command, not several`);
  }
  if (map2["token-ttl-minutes"] !== void 0 && given[0] !== "token-command") {
    throw new Error(`${where}.token-ttl-minutes is for token-command`);
  }
  let token;
  if (given.length === 0) {
    token = void 0;
  } else if (given[0] === "token-env") {
    const name = map2["token-env"];
    if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)) {
      throw new Error(`${where}.token-env must be the name of an environment variable`);
    }
    token = { kind: "env", name };
  } else if (given[0] === "token-file") {
    const file = map2["token-file"];
    if (typeof file !== "string" || file.trim() === "") {
      throw new Error(`${where}.token-file must be the path of the token's file`);
    }
    token = { kind: "file", path: resolvePath2(file.trim(), `${where}.token-file`) };
  } else {
    const command = map2["token-command"];
    const argv = typeof command === "string" ? [command] : command;
    if (!Array.isArray(argv) || argv.length === 0 || argv.length > 20 || argv.some((part) => typeof part !== "string" || part === "")) {
      throw new Error(
        `${where}.token-command must be a program, or a list of the program and its arguments`
      );
    }
    const [program, ...args] = argv;
    const ttl = map2["token-ttl-minutes"] ?? DEFAULT_TOKEN_TTL_MINUTES;
    if (typeof ttl !== "number" || !Number.isInteger(ttl) || ttl < 1 || ttl > 1440) {
      throw new Error(`${where}.token-ttl-minutes must be a whole number from 1 to 1440`);
    }
    token = {
      kind: "command",
      argv: [resolvePath2(program, `${where}.token-command`), ...args],
      ttlMs: ttl * 6e4
    };
  }
  const repos2 = map2.repos ?? [];
  if (!Array.isArray(repos2)) {
    throw new Error(`${where}.repos must list the owner/name repositories apps may read`);
  }
  const list3 = [];
  for (const repo of repos2) {
    if (typeof repo !== "string" || !GITHUB_REPO.test(repo)) {
      throw new Error(`${where}.repos: ${JSON.stringify(repo)} is not owner/name`);
    }
    const lower = repo.toLowerCase();
    if (!list3.includes(lower)) {
      list3.push(lower);
    }
  }
  const userAuth = map2["user-auth"] === void 0 || map2["user-auth"] === null ? void 0 : parseUserAuth(map2["user-auth"], `${where}.user-auth`, resolvePath2, apps);
  return {
    ...token !== void 0 && { token },
    apps,
    repos: list3,
    ...userAuth !== void 0 && { userAuth },
    ...map2.slug !== void 0 && map2.slug !== null && { slug: parseSlug(map2.slug, `${where}.slug`) }
  };
}
__name(parseGithubAccess, "parseGithubAccess");
function parseApps(value2, where, resolvePath2) {
  if (value2 === void 0 || value2 === null) {
    return [];
  }
  if (!Array.isArray(value2) || value2.length === 0) {
    throw new Error(`${where} must list the bot's GitHub Apps ({name, app-id, key} each)`);
  }
  const apps = [];
  value2.forEach((entry, index) => {
    const app = parseApp(entry, `${where}[${index}]`, resolvePath2);
    if (apps.some((other) => other.name === app.name)) {
      throw new Error(`${where}: two Apps are named ${app.name}; names must differ`);
    }
    apps.push(app);
  });
  return apps;
}
__name(parseApps, "parseApps");
function parseApp(value2, where, resolvePath2) {
  if (value2 === null || typeof value2 !== "object" || Array.isArray(value2)) {
    throw new Error(
      `${where} must be a map with name, app-id and key (or name, client-id and client-secret-file for a sign-in-only App)`
    );
  }
  const map2 = value2;
  for (const key2 of Object.keys(map2)) {
    if (!APP_KEYS.includes(key2)) {
      throw new Error(`${where}: unknown ${key2} (${APP_KEYS.join(", ")})`);
    }
  }
  const name = map2.name;
  if (typeof name !== "string" || !APP_NAME.test(name)) {
    throw new Error(`${where}.name must name the App (lower-case letters, digits and -)`);
  }
  const at = `${where} (${name})`;
  const signIn = parseClient(map2, at, resolvePath2);
  const key = map2.key;
  const hasKey = key !== void 0 && key !== null;
  if (!hasKey && signIn.clientId === void 0) {
    throw new Error(
      `${at}: give key (the App's private key, .pem) for installation tokens, or client-id and client-secret-file for a sign-in-only App`
    );
  }
  const id = map2["app-id"];
  const appId = typeof id === "number" ? String(id) : id;
  if ((hasKey || id !== void 0 && id !== null) && (typeof appId !== "string" || !/^[1-9][0-9]{0,15}$/.test(appId))) {
    throw new Error(`${at}.app-id must be the App's numeric id (on its settings page)`);
  }
  if (hasKey && (typeof key !== "string" || key.trim() === "")) {
    throw new Error(`${at}.key must be the path of the App's private key (.pem)`);
  }
  const keyFile = typeof key === "string" ? resolvePath2(key.trim(), `${at}.key`) : void 0;
  const hook = map2["webhook-secret-file"];
  if (hook !== void 0 && hook !== null && (typeof hook !== "string" || hook.trim() === "")) {
    throw new Error(`${at}.webhook-secret-file must be the path of a file`);
  }
  return {
    name,
    ...typeof appId === "string" && { appId },
    ...keyFile !== void 0 && { keyFile },
    ...signIn,
    ...typeof hook === "string" && {
      webhookSecretFile: resolvePath2(hook.trim(), `${at}.webhook-secret-file`)
    }
  };
}
__name(parseApp, "parseApp");
function parseClient(map2, where, resolvePath2) {
  const hasClientId = map2["client-id"] !== void 0 && map2["client-id"] !== null;
  const hasSecret = map2["client-secret-file"] !== void 0 && map2["client-secret-file"] !== null;
  if (!hasClientId && !hasSecret) {
    return {};
  }
  if (hasClientId !== hasSecret) {
    throw new Error(
      `${where}: client-id and client-secret-file go together (for people's sign-in)`
    );
  }
  const clientId = map2["client-id"];
  if (typeof clientId !== "string" || !CLIENT_ID.test(clientId)) {
    throw new Error(`${where}.client-id must be the GitHub App's client id`);
  }
  const secret = map2["client-secret-file"];
  if (typeof secret !== "string" || secret.trim() === "") {
    throw new Error(`${where}.client-secret-file must be the path of a file`);
  }
  return {
    clientId,
    clientSecretFile: resolvePath2(secret.trim(), `${where}.client-secret-file`)
  };
}
__name(parseClient, "parseClient");
function parseUserAuth(value2, where, resolvePath2, apps) {
  if (value2 === null || typeof value2 !== "object" || Array.isArray(value2)) {
    throw new Error(`${where} must be a map`);
  }
  const map2 = value2;
  for (const key of Object.keys(map2)) {
    if (!USER_AUTH_KEYS.includes(key)) {
      throw new Error(`${where}: unknown ${key} (key-file, actions, comments)`);
    }
  }
  const signIn = apps.flatMap(
    (app) => app.clientId !== void 0 && app.clientSecretFile !== void 0 ? [{ name: app.name, clientId: app.clientId, clientSecretFile: app.clientSecretFile }] : []
  );
  const legacy = parseClient(map2, where, resolvePath2);
  if (legacy.clientId !== void 0 && legacy.clientSecretFile !== void 0) {
    if (!signIn.some((app) => app.clientId === legacy.clientId)) {
      signIn.push({
        name: LEGACY_SIGN_IN_APP,
        clientId: legacy.clientId,
        clientSecretFile: legacy.clientSecretFile
      });
    }
  }
  if (signIn.length === 0) {
    throw new Error(
      `${where}: people sign in through one of the bot's apps with client-id and client-secret-file; none has them`
    );
  }
  const raw = map2["key-file"];
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new Error(`${where}.key-file must be the path of a file`);
  }
  const keyFile = resolvePath2(raw.trim(), `${where}.key-file`);
  if (signIn.some((app) => app.clientSecretFile === keyFile)) {
    throw new Error(`${where}: key-file must differ from the Apps' client-secret-file`);
  }
  const rawActions = map2.actions ?? [];
  if (!Array.isArray(rawActions)) {
    throw new Error(`${where}.actions must be a list of ${GITHUB_USER_ACTIONS.join(", ")}`);
  }
  const actions = [];
  for (const action of rawActions) {
    if (!GITHUB_USER_ACTIONS.includes(action)) {
      throw new Error(
        `${where}.actions: ${JSON.stringify(action)} is not one of ${GITHUB_USER_ACTIONS.join(", ")}`
      );
    }
    if (!actions.includes(action)) {
      actions.push(action);
    }
  }
  const rawComments = map2.comments ?? [];
  if (!Array.isArray(rawComments)) {
    throw new Error(`${where}.comments must be a list of the comments apps may post`);
  }
  const comments = [];
  for (const comment of rawComments) {
    if (typeof comment !== "string" || comment.trim() === "" || comment.length > GITHUB_USER_COMMENT_MAX) {
      throw new Error(
        `${where}.comments: ${JSON.stringify(comment)} must be a text of 1 to ${GITHUB_USER_COMMENT_MAX} characters`
      );
    }
    if (!comments.includes(comment)) {
      comments.push(comment);
    }
  }
  return { apps: signIn, keyFile, actions, comments };
}
__name(parseUserAuth, "parseUserAuth");
function parseSlug(value2, where) {
  if (value2 === void 0 || value2 === null || value2 === true) {
    return {};
  }
  if (value2 === false) {
    return { off: true };
  }
  if (typeof value2 !== "object" || Array.isArray(value2)) {
    throw new Error(`${where} must be false, or a map with model`);
  }
  const map2 = value2;
  for (const key of Object.keys(map2)) {
    if (key !== "model") {
      throw new Error(`${where}: unknown ${key} (model)`);
    }
  }
  if (map2.model === void 0 || map2.model === null) {
    return {};
  }
  if (typeof map2.model !== "string" || !/^[\w.:-]{1,64}$/.test(map2.model)) {
    throw new Error(`${where}.model must be a model's name, such as haiku`);
  }
  return { model: map2.model };
}
__name(parseSlug, "parseSlug");

// extensions/github/app-create.ts
import { createPrivateKey as createPrivateKey2, randomBytes as randomBytes2 } from "node:crypto";
import { lstat, mkdir, readFile as readFile6, rm as rm2 } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir as homedir2 } from "node:os";
import path4 from "node:path";
import { pathToFileURL } from "node:url";

// extensions/github/app-install.ts
function installUrl(slug, targetId, repositoryIds = []) {
  const base = `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`;
  if (targetId === void 0) {
    return base;
  }
  const query = new URLSearchParams({ suggested_target_id: String(targetId) });
  for (const id of repositoryIds) {
    query.append("repository_ids[]", String(id));
  }
  return `${base}/permissions?${query.toString()}`;
}
__name(installUrl, "installUrl");
function installationOf(value2) {
  if (value2 === null || typeof value2 !== "object") {
    return void 0;
  }
  const raw = value2;
  const login = raw.account?.login;
  if (typeof raw.id !== "number" || typeof login !== "string") {
    return void 0;
  }
  return {
    id: raw.id,
    account: login,
    selection: raw.repository_selection === "all" ? "all" : "selected",
    ...typeof raw.app_id === "number" && { appId: raw.app_id }
  };
}
__name(installationOf, "installationOf");
function repoNames(value2) {
  if (!Array.isArray(value2)) {
    return [];
  }
  return value2.flatMap((repo) => {
    const name = repo?.full_name;
    return typeof name === "string" ? [name.toLowerCase()] : [];
  });
}
__name(repoNames, "repoNames");
function missingFrom(picked, installations) {
  return picked.filter((repo) => {
    const owner = repo.split("/")[0]?.toLowerCase();
    return !installations.some(
      (installation) => installation.repos === "all" ? installation.account.toLowerCase() === owner : installation.repos.includes(repo.toLowerCase())
    );
  });
}
__name(missingFrom, "missingFrom");

// extensions/github/page.ts
import { createHash } from "node:crypto";
function escapeHtml2(text4) {
  return text4.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("'", "&#39;");
}
__name(escapeHtml2, "escapeHtml");
var CSS = [
  ":root{color-scheme:light dark;--bg:#f6f8fa;--canvas:#ffffff;--fg:#1f2328;--muted:#59636e;",
  "--border:#d1d9e0;--accent:#0969da;--btn:#1f883d;--btn-hover:#1a7f37;--btn-fg:#ffffff;",
  "--danger:#d1242f;--ok:#1a7f37;--subtle:#f6f8fa}",
  "@media (prefers-color-scheme:dark){:root{--bg:#010409;--canvas:#0d1117;--fg:#f0f6fc;",
  "--muted:#9198a1;--border:#3d444d;--accent:#4493f8;--btn:#238636;--btn-hover:#29903b;",
  "--danger:#f85149;--ok:#3fb950;--subtle:#151b23}}",
  "*{box-sizing:border-box}",
  'html,body{margin:0;padding:0}body{background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif,"Apple Color Emoji","Segoe UI Emoji";',
  "-webkit-text-size-adjust:100%;min-height:100vh;display:flex;flex-direction:column;align-items:center}",
  "header.top{width:100%;background:var(--canvas);border-bottom:1px solid var(--border);padding:12px 16px}",
  "header.top div{max-width:440px;margin:0 auto;display:flex;align-items:center;gap:10px;font-weight:600;font-size:15px;overflow-wrap:anywhere}",
  ".mark{flex:none;width:28px;height:28px;border-radius:50%;background:var(--subtle);border:1px solid var(--border);",
  "display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;color:var(--muted)}",
  "main{width:100%;max-width:440px;padding:24px 16px 16px}",
  ".card{background:var(--canvas);border:1px solid var(--border);border-radius:6px;padding:24px 20px}",
  "h1{font-size:20px;font-weight:600;line-height:1.3;margin:0 0 12px;overflow-wrap:anywhere}",
  "h1 .icon{margin-right:6px}.ok .icon{color:var(--ok)}.error .icon{color:var(--danger)}",
  ".card *:last-child{margin-bottom:0}p{margin:0 0 12px;overflow-wrap:anywhere}.muted{color:var(--muted);font-size:13px}",
  "code,b.name{font-family:ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,monospace;font-size:13px;",
  "background:var(--subtle);border:1px solid var(--border);border-radius:6px;padding:1px 6px;font-weight:600}b.name{white-space:nowrap}",
  "a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}",
  ".actions{display:flex;flex-direction:column;gap:8px;margin-top:20px}",
  ".btn{display:block;width:100%;text-align:center;font:inherit;font-weight:500;font-size:14px;line-height:20px;",
  "padding:9px 16px;border-radius:6px;border:1px solid var(--border);background:var(--subtle);color:var(--fg);cursor:pointer;text-decoration:none}",
  ".btn:hover{text-decoration:none;filter:brightness(0.97)}",
  ".btn-primary{background:var(--btn);border-color:rgba(31,35,40,.15);color:var(--btn-fg)}",
  ".btn-primary:hover{background:var(--btn-hover);filter:none}",
  ".note{margin:8px 0 0;text-align:center}.note:empty{display:none}",
  "footer{width:100%;max-width:440px;padding:0 16px 24px;text-align:center;color:var(--muted);font-size:12px;overflow-wrap:anywhere}"
].join("");
var STYLE_SRC = `'sha256-${createHash("sha256").update(CSS).digest("base64")}'`;
function pageHeading(botName) {
  return `${botName} - GitHub`;
}
__name(pageHeading, "pageHeading");
function layoutPage(layout) {
  const heading = escapeHtml2(pageHeading(layout.botName));
  const initial = escapeHtml2(Array.from(layout.botName.trim())[0]?.toUpperCase() ?? "?");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">${layout.head ?? ""}<title>${heading}</title><style>${CSS}</style></head><body><header class="top"><div><span class="mark" aria-hidden="true">${initial}</span><span>${heading}</span></div></header><main><div class="card">${layout.body}</div></main><footer>A page of the bot ${escapeHtml2(layout.botName)}, not of GitHub.</footer>${layout.scripts ?? ""}</body></html>`;
}
__name(layoutPage, "layoutPage");

// extensions/github/poll.ts
var GITHUB_API = "https://api.github.com";
var HTTP_TIMEOUT_MS = 3e4;
function fetchGet(timeoutMs = HTTP_TIMEOUT_MS) {
  return async (url, headers) => {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    return {
      status: response.status,
      header: /* @__PURE__ */ __name((name) => response.headers.get(name) ?? void 0, "header"),
      json: /* @__PURE__ */ __name(() => response.json(), "json")
    };
  };
}
__name(fetchGet, "fetchGet");
var MAX_TITLE = 300;
function isoTime(value2) {
  if (typeof value2 !== "string") {
    return void 0;
  }
  const ms = Date.parse(value2);
  return Number.isFinite(ms) ? ms : void 0;
}
__name(isoTime, "isoTime");
function parseGithubItem(value2) {
  if (value2 === null || typeof value2 !== "object") {
    return void 0;
  }
  const raw = value2;
  const number = raw.number;
  const createdAt = isoTime(raw.created_at);
  const updatedAt = isoTime(raw.updated_at);
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0 || createdAt === void 0 || updatedAt === void 0 || raw.state !== "open" && raw.state !== "closed" || typeof raw.html_url !== "string" || !raw.html_url.startsWith("https://github.com/")) {
    return void 0;
  }
  const pull = raw.pull_request !== null && typeof raw.pull_request === "object" ? raw.pull_request : void 0;
  const mergedAt = pull !== void 0 ? isoTime(pull.merged_at) : void 0;
  const user = raw.user !== null && typeof raw.user === "object" ? raw.user : void 0;
  const labels = Array.isArray(raw.labels) ? raw.labels.map(
    (label) => label !== null && typeof label === "object" ? label.name : label
  ).filter((name) => typeof name === "string").slice(0, 20) : [];
  const closedAt = isoTime(raw.closed_at);
  const state = raw.state === "open" ? "open" : mergedAt !== void 0 ? "merged" : "closed";
  return {
    number,
    title: typeof raw.title === "string" ? raw.title.slice(0, MAX_TITLE) : "",
    ...typeof user?.login === "string" && { author: user.login },
    state,
    ...typeof raw.state_reason === "string" && { stateReason: raw.state_reason },
    kind: pull !== void 0 ? "pr" : "issue",
    labels,
    url: raw.html_url,
    createdAt,
    updatedAt,
    updated: raw.updated_at,
    ...closedAt !== void 0 && { closedAt },
    ...mergedAt !== void 0 && { mergedAt },
    ...pull !== void 0 && raw.draft === true && { draft: true }
  };
}
__name(parseGithubItem, "parseGithubItem");
function stateKey(item) {
  return item.state === "open" && item.draft === true ? "draft" : item.state;
}
__name(stateKey, "stateKey");
var HEADERS = {
  accept: "application/vnd.github+json",
  "x-github-api-version": "2022-11-28",
  // GitHub refuses requests without a User-Agent; a generic one, nothing about the user.
  "user-agent": "teleclaude"
};
async function pollGithubRepo(repo, state, http, now, api = GITHUB_API) {
  const cursor = state.cursor();
  const base = `${api}/repos/${repo}/issues?state=all&sort=updated&per_page=100`;
  const url = cursor?.since === void 0 ? `${base}&direction=desc` : `${base}&direction=asc&since=${encodeURIComponent(cursor.since)}`;
  const answer = await getList(
    http,
    url,
    cursor?.url === url ? cursor.etag : void 0,
    now,
    "issues"
  );
  if (answer.kind === "not-modified") {
    if (cursor !== void 0) {
      state.setCursor({ ...cursor, polledAt: now });
    }
    return { kind: "ok", events: [], notModified: true };
  }
  if (answer.kind !== "list") {
    return answer;
  }
  const items = answer.body.map(parseGithubItem).filter((item) => item !== void 0);
  const etag = answer.etag;
  if (cursor?.since === void 0) {
    const serverNow = answer.serverNow;
    const since = new Date(serverNow).toISOString().replace(/\.\d{3}Z$/, "Z");
    state.setStates(
      items.map((item) => ({
        item: String(item.number),
        state: stateKey(item),
        updatedAt: item.updatedAt
      }))
    );
    state.setCursor({ since, baselineAt: cursor?.baselineAt ?? serverNow, polledAt: now });
    return { kind: "ok", events: [], baseline: true };
  }
  const previous = state.states(items.map((item) => String(item.number)));
  const sinceMs = isoTime(cursor.since) ?? cursor.baselineAt;
  const events = [];
  let latest = cursor.since;
  let latestMs = sinceMs;
  for (const item of items) {
    events.push(
      ...changesOf(repo, item, previous.get(String(item.number)), cursor.baselineAt, sinceMs)
    );
    if (item.updatedAt > latestMs) {
      latestMs = item.updatedAt;
      latest = item.updated;
    }
  }
  state.setStates(
    items.map((item) => ({
      item: String(item.number),
      state: stateKey(item),
      updatedAt: item.updatedAt
    }))
  );
  state.setCursor({
    since: latest,
    // The ETag answers this URL; the next poll asks again with the same cursor only when nothing moved.
    ...etag !== void 0 && latest === cursor.since && { url, etag },
    baselineAt: cursor.baselineAt,
    polledAt: now
  });
  return { kind: "ok", events };
}
__name(pollGithubRepo, "pollGithubRepo");
async function getList(http, url, etag, now, what) {
  const headers = { ...HEADERS };
  if (etag !== void 0) {
    headers["if-none-match"] = etag;
  }
  let response;
  try {
    response = await http(url, headers);
  } catch (error) {
    return { kind: "error", message: error.message };
  }
  if (response.status === 304 && etag !== void 0) {
    return { kind: "not-modified" };
  }
  if (response.status === 403 || response.status === 429) {
    const limited = retryAt(response, now);
    if (limited !== void 0) {
      return { kind: "limited", retryAt: limited };
    }
    return { kind: "error", message: `GitHub answered ${response.status}` };
  }
  if (response.status === 404 || response.status === 410 || response.status === 451) {
    return { kind: "not-found" };
  }
  if (response.status !== 200) {
    return { kind: "error", message: `GitHub answered ${response.status}` };
  }
  let body;
  try {
    body = await response.json();
  } catch (error) {
    return {
      kind: "error",
      message: `GitHub sent an unreadable answer: ${error.message}`
    };
  }
  if (!Array.isArray(body)) {
    return { kind: "error", message: `GitHub sent something other than a list of ${what}` };
  }
  const date = Date.parse(response.header("date") ?? "");
  const responseEtag = response.header("etag");
  return {
    kind: "list",
    body,
    ...responseEtag !== void 0 && { etag: responseEtag },
    serverNow: Number.isFinite(date) ? date : now
  };
}
__name(getList, "getList");
function changesOf(repo, item, before, baselineAt, sinceMs) {
  const event = /* @__PURE__ */ __name((action, at) => ({
    source: "github",
    repo,
    kind: item.kind,
    action,
    number: item.number,
    title: item.title,
    ...item.author !== void 0 && { author: item.author },
    state: item.state,
    ...item.state === "closed" && item.stateReason !== void 0 && { stateReason: item.stateReason },
    ...item.draft === true && { draft: true },
    labels: item.labels,
    url: item.url,
    at
  }), "event");
  const ended = /* @__PURE__ */ __name(() => item.state === "merged" ? event("merged", item.mergedAt ?? item.updatedAt) : event("closed", item.closedAt ?? item.updatedAt), "ended");
  if (before === void 0) {
    if (item.createdAt >= baselineAt) {
      return item.state === "open" ? [event("opened", item.createdAt)] : [event("opened", item.createdAt), ended()];
    }
    const endedAt = item.mergedAt ?? item.closedAt;
    return item.state !== "open" && endedAt !== void 0 && endedAt >= sinceMs ? [ended()] : [];
  }
  const now = stateKey(item);
  if (before === now) {
    return [];
  }
  if (item.state === "open") {
    if (before === "draft") {
      return [event("ready", item.updatedAt)];
    }
    return before === "open" ? [] : [event("reopened", item.updatedAt)];
  }
  return [ended()];
}
__name(changesOf, "changesOf");
function retryAt(response, now) {
  const after = Number(response.header("retry-after"));
  if (Number.isFinite(after) && after > 0) {
    return now + after * 1e3;
  }
  if (response.header("x-ratelimit-remaining") === "0") {
    const reset = Number(response.header("x-ratelimit-reset"));
    return Number.isFinite(reset) && reset > 0 ? Math.max(now, reset * 1e3 + 1e3) : now + 36e5;
  }
  return void 0;
}
__name(retryAt, "retryAt");
var GITHUB_WEBHOOK_EVENTS = ["issues", "pull_request", "release"];
var WEBHOOK_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
function webhookEvent(name, payload) {
  if (payload === null || typeof payload !== "object") {
    return void 0;
  }
  const body = payload;
  if (name === "release") {
    return releaseWebhookEvent(body);
  }
  const action = name === "pull_request" && body.action === "ready_for_review" ? "ready" : body.action;
  if (action !== "opened" && action !== "closed" && action !== "reopened" && action !== "ready") {
    return void 0;
  }
  const fullName = webhookRepo(body);
  if (fullName === void 0) {
    return void 0;
  }
  let raw;
  if (name === "issues") {
    const issue = body.issue;
    if (issue === null || typeof issue !== "object" || "pull_request" in issue) {
      return void 0;
    }
    raw = issue;
  } else if (name === "pull_request") {
    const pull = body.pull_request;
    if (pull === null || typeof pull !== "object") {
      return void 0;
    }
    const merged = pull.merged_at;
    raw = { ...pull, pull_request: { merged_at: merged ?? null } };
  } else {
    return void 0;
  }
  const item = parseGithubItem(raw);
  if (item === void 0) {
    return void 0;
  }
  const happened = action === "closed" && item.state === "merged" ? "merged" : action;
  const at = happened === "opened" ? item.createdAt : happened === "merged" ? item.mergedAt ?? item.updatedAt : happened === "closed" ? item.closedAt ?? item.updatedAt : item.updatedAt;
  return {
    source: "github",
    repo: fullName.toLowerCase(),
    kind: item.kind,
    action: happened,
    number: item.number,
    title: item.title,
    ...item.author !== void 0 && { author: item.author },
    state: item.state,
    ...item.state === "closed" && item.stateReason !== void 0 && { stateReason: item.stateReason },
    ...item.draft === true && { draft: true },
    labels: item.labels,
    url: item.url,
    at
  };
}
__name(webhookEvent, "webhookEvent");
function webhookRepo(body) {
  const repository = body.repository !== null && typeof body.repository === "object" ? body.repository : void 0;
  const fullName = repository?.full_name;
  return typeof fullName === "string" && WEBHOOK_REPO.test(fullName) ? fullName : void 0;
}
__name(webhookRepo, "webhookRepo");
function releaseWebhookEvent(body) {
  if (body.action !== "published") {
    return void 0;
  }
  const fullName = webhookRepo(body);
  const release = parseGithubRelease(body.release);
  if (fullName === void 0 || release === void 0 || release.draft || release.publishedAt === void 0) {
    return void 0;
  }
  return releaseEvent(fullName.toLowerCase(), release, release.publishedAt);
}
__name(releaseWebhookEvent, "releaseWebhookEvent");
var MAX_RELEASE_NOTES = 2e4;
function parseGithubRelease(value2) {
  if (value2 === null || typeof value2 !== "object") {
    return void 0;
  }
  const raw = value2;
  const id = raw.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || typeof raw.tag_name !== "string" || raw.tag_name === "" || typeof raw.html_url !== "string" || !raw.html_url.startsWith("https://github.com/")) {
    return void 0;
  }
  const tag = raw.tag_name.slice(0, MAX_TITLE);
  const author = raw.author !== null && typeof raw.author === "object" ? raw.author.login : void 0;
  const publishedAt = isoTime(raw.published_at);
  return {
    id,
    tag,
    name: typeof raw.name === "string" && raw.name !== "" ? raw.name.slice(0, MAX_TITLE) : tag,
    notes: typeof raw.body === "string" ? raw.body.slice(0, MAX_RELEASE_NOTES) : "",
    ...typeof author === "string" && { author },
    url: raw.html_url,
    draft: raw.draft === true,
    prerelease: raw.prerelease === true,
    ...publishedAt !== void 0 && { publishedAt }
  };
}
__name(parseGithubRelease, "parseGithubRelease");
function releaseEvent(repo, release, at) {
  return {
    source: "github",
    repo,
    kind: "release",
    action: "published",
    number: release.id,
    title: release.name,
    ...release.author !== void 0 && { author: release.author },
    state: "published",
    labels: release.prerelease ? ["pre-release"] : [],
    url: release.url,
    tag: release.tag,
    notes: release.notes,
    ...release.prerelease && { prerelease: true },
    at
  };
}
__name(releaseEvent, "releaseEvent");
var MAX_SEEN_RELEASES = 200;
async function pollGithubReleases(repo, state, http, now, api = GITHUB_API) {
  const cursor = state.cursor();
  const url = `${api}/repos/${repo}/releases?per_page=30`;
  const answer = await getList(http, url, cursor?.etag, now, "releases");
  if (answer.kind === "not-modified") {
    if (cursor !== void 0) {
      state.setCursor({ ...cursor, polledAt: now });
    }
    return { kind: "ok", events: [], notModified: true };
  }
  if (answer.kind !== "list") {
    return answer;
  }
  const published = answer.body.map(parseGithubRelease).filter((release) => release !== void 0 && !release.draft);
  const ids = published.map((release) => release.id);
  if (cursor === void 0) {
    state.setCursor({
      baselineAt: answer.serverNow,
      seen: ids.slice(0, MAX_SEEN_RELEASES),
      ...answer.etag !== void 0 && { etag: answer.etag },
      polledAt: now
    });
    return { kind: "ok", events: [], baseline: true };
  }
  const seen = new Set(cursor.seen);
  const events = published.filter(
    (release) => !seen.has(release.id) && (release.publishedAt ?? cursor.baselineAt) >= cursor.baselineAt
  ).map((release) => releaseEvent(repo, release, release.publishedAt ?? answer.serverNow)).sort((a, b) => a.at - b.at);
  state.setCursor({
    baselineAt: cursor.baselineAt,
    seen: [.../* @__PURE__ */ new Set([...ids, ...cursor.seen])].slice(0, MAX_SEEN_RELEASES),
    ...answer.etag !== void 0 && { etag: answer.etag },
    polledAt: now
  });
  return { kind: "ok", events };
}
__name(pollGithubReleases, "pollGithubReleases");

// extensions/github/webhook.ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path2 from "node:path";

// src/shared/config.ts
import { readFileSync, statSync } from "node:fs";
var import_yaml4 = __toESM(require_dist(), 1);
import { homedir } from "node:os";
import path from "node:path";
import { inspect } from "node:util";

// src/shared/code-commands.ts
import { constants as bufferConstants } from "node:buffer";
var ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
var MAX_ENV_NAMES = 32;
function checkEnvNames(value2) {
  if (!Array.isArray(value2) || value2.length === 0 || value2.length > MAX_ENV_NAMES || !value2.every((name) => typeof name === "string" && ENV_NAME.test(name))) {
    return `must be a list of 1-${MAX_ENV_NAMES} environment variable names (letters, digits and _, not starting with a digit)`;
  }
  const refused2 = value2.filter(
    (name) => name === "NODE_OPTIONS" || name.startsWith("TELECLAUDE_")
  );
  if (refused2.length > 0) {
    return `can't pass ${refused2.join(", ")}: NODE_OPTIONS loads code, and TELECLAUDE_* are the run's own`;
  }
  if (new Set(value2).size !== value2.length) {
    return "names a variable twice";
  }
  return void 0;
}
__name(checkEnvNames, "checkEnvNames");
var DIALOG_MODES = ["restart", "concurrent"];
var DEFAULT_CODE_RATE = { count: 10, windowMs: 6e4 };
var DEFAULT_CODE_TIMEOUT_MS = 6e4;
var MAX_CODE_TIMEOUT_MS = 10 * 6e4;
var OWNER_NOTICE_WINDOW_MS = 60 * 60 * 1e3;
var MAX_JSON_BODY = bufferConstants.MAX_STRING_LENGTH - 1024 * 1024;
var PUSH_ANSWER_TTL_MS = 10 * 6e4;
var MAX_PUSH_DATA = 32 * 1024;
var MAX_DIALOG_STATE = 16 * 1024;
var WIRE_CALLS = [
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
function parseTimeout(value2) {
  if (typeof value2 !== "string") {
    return void 0;
  }
  const match = /^\s*(\d{1,5})\s*(s|m)\s*$/.exec(value2);
  if (match === null) {
    return void 0;
  }
  const ms = Number(match[1]) * (match[2] === "s" ? 1e3 : 6e4);
  return ms >= 1e3 && ms <= MAX_CODE_TIMEOUT_MS ? ms : void 0;
}
__name(parseTimeout, "parseTimeout");

// src/shared/identity.ts
var MAX_IDENTITY_NAME = 64;
var TOPIC_MARKS = /(?:\s*(?:🟢|⏳|🔴))+\s*$/u;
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
__name(cleanSessionName, "cleanSessionName");

// src/shared/roles.ts
var GENERIC_ROLE = "generic";
var FRONT_DESK_ROLE = "front-desk";
var ROLE_NAME = /^[a-z][a-z0-9-]{0,31}$/;
var ROLE_DISPATCHES = [
  "one-active",
  "all",
  "first-available",
  "round-robin",
  "pick"
];
var ROLE_OFFLINES = ["hold", "front-desk"];
var PICK_DEADLINE_MS = 1e4;
var ROLE_RESPONSES = ["each", "collect", "one"];
var FRONT_DESK_DEFINITION = { dispatch: "one-active" };
var DEFAULT_ROLES = {
  default: GENERIC_ROLE,
  defined: /* @__PURE__ */ new Map([[FRONT_DESK_ROLE, FRONT_DESK_DEFINITION]])
};

// src/shared/unknown-keys.ts
var sink;
var scopedSink;
var scope;
function collectUnknownKeys(parse4) {
  const outer = sink;
  const outerScoped = scopedSink;
  const warnings = [];
  const scoped = /* @__PURE__ */ new Map();
  sink = warnings;
  scopedSink = scoped;
  try {
    return { value: parse4(), warnings, scoped };
  } finally {
    sink = outer;
    scopedSink = outerScoped;
  }
}
__name(collectUnknownKeys, "collectUnknownKeys");
function setWarningScope(name) {
  const outer = scope;
  scope = name;
  return outer;
}
__name(setWarningScope, "setWarningScope");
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
__name(note, "note");
function noteWarning(message) {
  note(message);
}
__name(noteWarning, "noteWarning");
function checkUnknownKeys(map2, known2, where, fail2) {
  for (const key of Object.keys(map2)) {
    if (known2.includes(key)) {
      continue;
    }
    const near = closest(key, known2);
    if (sink === void 0) {
      throw fail2(
        `${where}: unknown key "${key}"${near === void 0 ? "" : ` (did you mean "${near}"?)`} (expected: ${known2.join(", ")})`
      );
    }
    delete map2[key];
    note(
      `${where}: ignored unknown key "${key}"${near === void 0 ? " (written for a newer teleclaude?)" : ` (did you mean "${near}"?)`}`
    );
  }
}
__name(checkUnknownKeys, "checkUnknownKeys");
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
__name(closest, "closest");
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
__name(editDistance, "editDistance");

// src/shared/routes.ts
var ROUTES = ["agent", "delegate", "triage", "deterministic"];
var HELPER_ROUTES = ["delegate", "triage"];
var ROUTE_SPEC_KEYS = [
  "route",
  "delegate",
  "triage",
  "instructions",
  "instructions-file",
  "model",
  "session",
  "role"
];
function parseRouteSession(value2, where) {
  if (value2 === void 0 || value2 === null) {
    return void 0;
  }
  if (typeof value2 !== "string") {
    throw new RouteError(`${where}.session must be a session's name`);
  }
  try {
    return cleanSessionName(value2);
  } catch (error) {
    throw new RouteError(`${where}.session: ${error.message}`);
  }
}
__name(parseRouteSession, "parseRouteSession");
function parseRouteRole(value2, where, session) {
  if (value2 === void 0 || value2 === null) {
    return void 0;
  }
  if (session !== void 0 && session !== null) {
    throw new RouteError(
      `${where}: give session or role, not both (session pins one session; role lets the role's dispatch pick)`
    );
  }
  if (typeof value2 !== "string" || !ROLE_NAME.test(value2)) {
    throw new RouteError(
      `${where}.role must be a role's name (lowercase letters, digits and dashes, starting with a letter)`
    );
  }
  if (value2 === GENERIC_ROLE) {
    throw new RouteError(
      `${where}.role: generic means no role, so no route can name it; name a session instead`
    );
  }
  return value2;
}
__name(parseRouteRole, "parseRouteRole");
function routeNames(from) {
  return {
    ...from?.session !== void 0 && { session: from.session },
    ...from?.role !== void 0 && { role: from.role }
  };
}
__name(routeNames, "routeNames");
var RouteError = class extends Error {
  static {
    __name(this, "RouteError");
  }
  name = "RouteError";
};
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
__name(parseRouteSpec, "parseRouteSpec");
function isHelperRoute(route) {
  return route === "delegate" || route === "triage";
}
__name(isHelperRoute, "isHelperRoute");
function parseDefinition(value2, where, options) {
  if (value2 === null || typeof value2 !== "object" || Array.isArray(value2)) {
    throw new RouteError(
      `${where} must be a map with instructions or instructions-file, and model`
    );
  }
  const map2 = value2;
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
__name(parseDefinition, "parseDefinition");
function parseFlatDefinition(map2, where, options) {
  if (map2["instructions-file"] !== void 0 && map2.instructions !== void 0) {
    throw new RouteError(`${where}: set instructions or instructions-file, not both`);
  }
  let instructions;
  if (map2["instructions-file"] !== void 0) {
    const text4 = options.readInstructions(map2["instructions-file"], `${where}.instructions-file`);
    if (text4.trim() === "") {
      throw new RouteError(`${where}.instructions-file is empty`);
    }
    instructions = text4.trim();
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
__name(parseFlatDefinition, "parseFlatDefinition");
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
__name(parseLooseRouteSpec, "parseLooseRouteSpec");
function looseRouteDefinition(spec) {
  return isHelperRoute(spec.route) ? spec[spec.route] : void 0;
}
__name(looseRouteDefinition, "looseRouteDefinition");

// src/shared/apps.ts
var MODEL_ROUTE_TYPES = ["triage", "delegate", "agent"];
var DEFAULT_RELAY_LIMITS = {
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
var DIRECT_LINK_NAME = /^[A-Za-z0-9_]{3,30}$/;
var DIRECT_LINK_MAIN = "main-app";
function isDirectLink(value2) {
  return value2 === DIRECT_LINK_MAIN || DIRECT_LINK_NAME.test(value2);
}
__name(isDirectLink, "isDirectLink");
var DEFAULT_MAX_APPS = 30;
var DEFAULT_MAX_APP_BYTES = 20 * 1024 * 1024;
var DAY_MS = 24 * 60 * 60 * 1e3;
var DEFAULT_UNUSED_AFTER_MS = 7 * DAY_MS;
var MAX_APP_DEPTH = 8;
var MAX_ANSWER_BYTES = 256 * 1024;
var ASYNC_ANSWER_TTL_MS = 10 * 60 * 1e3;
var EVENT_BUFFER_TTL_MS = 10 * 60 * 1e3;
var EVENT_BUFFER_BYTES = 4 * 1024 * 1024;
var MAX_PUSH_BYTES = 64 * 1024;
var TICKET_TTL_MS = 10 * 60 * 1e3;
var SESSION_MAX_MS = 7 * DAY_MS;
var BEARER_TTL_MS = 15 * 60 * 1e3;
var TC_SEGMENT = "_tc";
var RESERVED_MOUNTS = ["/webhooks/", "/health/", "/_tc/"];
var MOUNT_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,62}$/;
var APP_ID = /^[a-z][a-z0-9-]{2,39}$/;
var FILE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
var CONTENT_TYPES = {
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
function extensionOf(file) {
  const name = file.slice(file.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}
__name(extensionOf, "extensionOf");
function contentTypeOf(file) {
  return CONTENT_TYPES[extensionOf(file)];
}
__name(contentTypeOf, "contentTypeOf");
function checkAppId(id) {
  if (!APP_ID.test(id)) {
    return `app id ${JSON.stringify(id)} must be 3-40 of a-z, 0-9 and -, starting with a letter`;
  }
  return void 0;
}
__name(checkAppId, "checkAppId");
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
__name(checkMount, "checkMount");
function mountsOverlap(a, b) {
  return a.startsWith(b) || b.startsWith(a);
}
__name(mountsOverlap, "mountsOverlap");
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
__name(checkFilePath, "checkFilePath");
function parseBytes(value2) {
  if (typeof value2 === "number") {
    return Number.isSafeInteger(value2) && value2 > 0 ? value2 : void 0;
  }
  if (typeof value2 !== "string") {
    return void 0;
  }
  const match = /^\s*(\d+)\s*(B|KiB|MiB|GiB|KB|MB|GB)?\s*$/.exec(value2);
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
__name(parseBytes, "parseBytes");
function parseAccess(value2) {
  if (value2 === void 0 || value2 === "owner") {
    return "owner";
  }
  if (value2 === "public" || value2 === "any") {
    return value2;
  }
  if (value2 === null || typeof value2 !== "object" || Array.isArray(value2)) {
    return { error: 'access must be "owner", "any", "public" or {users, dm, group, app, chats}' };
  }
  const map2 = value2;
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
__name(parseAccess, "parseAccess");
function parseRate(value2) {
  if (typeof value2 !== "string") {
    return void 0;
  }
  const match = /^\s*(\d{1,6})\s*\/\s*(s|sec|min|m|h|hour)\s*$/.exec(value2);
  if (match === null || Number(match[1]) < 1) {
    return void 0;
  }
  const unit = match[2];
  const windowMs = unit.startsWith("s") ? 1e3 : unit.startsWith("h") ? 36e5 : 6e4;
  return { count: Number(match[1]), windowMs };
}
__name(parseRate, "parseRate");
var CORE_HANDLER_TYPES = [
  "static-json",
  "extension",
  "code",
  ...MODEL_ROUTE_TYPES
];

// src/shared/boosts.ts
var BOOST_THANKS_ROUTES = ["deterministic"];
var BOOST_PLACEHOLDERS = ["name", "first_name", "username", "group", "count"];

// src/shared/custody.ts
var import_yaml = __toESM(require_dist(), 1);

// src/shared/session-trust.ts
var TRIGGER_KINDS = [
  "github-webhook",
  "github-poll",
  "event-source",
  "watch-backlog",
  "poll-closed",
  "peer-bot",
  "telegram-event"
];
var PEOPLE_ACCESS = ["owner", "creator", "dm", "group", "stranger"];

// src/shared/grants.ts
var CAPABILITIES = ["images.generate"];
function isCapability(value2) {
  return CAPABILITIES.includes(value2);
}
__name(isCapability, "isCapability");
var DEFAULT_PERMISSION_TIMEOUT_MS = 5 * 60 * 1e3;
var ENTRY_KEYS = ["people", "role", "sandbox", "person"];
function parseGrants(value2, where, helpers) {
  if (value2 === void 0 || value2 === null) {
    return void 0;
  }
  if (typeof value2 !== "object" || Array.isArray(value2)) {
    helpers.fail(`${where} must be a map of capabilities (${CAPABILITIES.join(", ")})`);
  }
  const grants = /* @__PURE__ */ new Map();
  for (const [capability, list3] of Object.entries(value2)) {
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
__name(parseGrants, "parseGrants");
function parseEntry(entry, at, helpers) {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return helpers.fail(`${at} must be a map with one of ${ENTRY_KEYS.join(", ")}`);
  }
  const keys = Object.keys(entry);
  const [key] = keys;
  if (keys.length !== 1 || !ENTRY_KEYS.includes(key ?? "")) {
    return helpers.fail(`${at} must have exactly one of ${ENTRY_KEYS.join(", ")}`);
  }
  const value2 = entry[key];
  switch (key) {
    case "people": {
      if (!Array.isArray(value2) || value2.length === 0) {
        return helpers.fail(`${at}.people must be a list of ${PEOPLE_ACCESS.join(", ")}`);
      }
      const people = [];
      for (const level of value2) {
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
      if (typeof value2 !== "string") {
        return helpers.fail(`${at}.role must be a role's name`);
      }
      const problem = helpers.roleProblem(value2);
      if (problem !== void 0) {
        return helpers.fail(`${at}.role: ${problem}`);
      }
      return { role: value2 };
    }
    case "sandbox": {
      if (typeof value2 !== "string") {
        return helpers.fail(`${at}.sandbox must be a sandbox profile's name`);
      }
      const problem = helpers.sandboxProblem(value2);
      if (problem !== void 0) {
        return helpers.fail(`${at}.sandbox: ${problem}`);
      }
      return { sandbox: value2 };
    }
    default: {
      if (typeof value2 !== "number" || !Number.isSafeInteger(value2) || value2 <= 0) {
        return helpers.fail(`${at}.person must be a person's numeric Telegram user ID`);
      }
      return { person: value2 };
    }
  }
}
__name(parseEntry, "parseEntry");

// src/shared/telemetry/otlp.ts
var SEVERITY = { debug: 5, info: 9, warn: 13, error: 17 };
var BY_SEVERITY = new Map(
  Object.entries(SEVERITY).map(([level, n]) => [n, level])
);

// src/shared/custody.ts
var PLAN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

// src/shared/envoy.ts
var import_yaml3 = __toESM(require_dist(), 1);

// src/shared/yaml-preserve.ts
var import_yaml2 = __toESM(require_dist(), 1);
var OPTIONS = { lineWidth: 0, flowCollectionPadding: false };
function wholeText(doc) {
  return doc.toString(OPTIONS);
}
__name(wholeText, "wholeText");
var Unsupported = class extends Error {
  static {
    __name(this, "Unsupported");
  }
};
function preservingText(original, edited) {
  const before = (0, import_yaml2.parseDocument)(original, { keepSourceTokens: false });
  if (before.errors.length > 0 || before.contents === null || edited.contents === null) {
    return wholeText(edited);
  }
  try {
    const splices = [];
    diff(original, before.contents, edited.contents, splices);
    const text4 = apply(original, splices);
    const check2 = (0, import_yaml2.parseDocument)(text4);
    if (check2.errors.length === 0 && JSON.stringify(check2.toJSON()) === JSON.stringify(edited.toJSON())) {
      return text4;
    }
  } catch (error) {
    if (!(error instanceof Unsupported)) {
      throw error;
    }
  }
  return wholeText(edited);
}
__name(preservingText, "preservingText");
function apply(original, splices) {
  let text4 = original;
  for (const splice of [...splices].sort((a, b) => b.start - a.start || b.end - a.end)) {
    text4 = `${text4.slice(0, splice.start)}${splice.text}${text4.slice(splice.end)}`;
  }
  return text4;
}
__name(apply, "apply");
function keyOf(pair) {
  const key = pair.key;
  return String((0, import_yaml2.isScalar)(key) ? key.value : key);
}
__name(keyOf, "keyOf");
function rangeOf(node) {
  const range = node.range;
  if (range === void 0 || range === null) {
    throw new Unsupported("a node without its place in the text");
  }
  return range;
}
__name(rangeOf, "rangeOf");
function lineStart(text4, at) {
  return text4.lastIndexOf("\n", at - 1) + 1;
}
__name(lineStart, "lineStart");
function nextLine(text4, at) {
  if (at > 0 && text4[at - 1] === "\n") {
    return at;
  }
  const end = text4.indexOf("\n", at);
  return end === -1 ? text4.length : end + 1;
}
__name(nextLine, "nextLine");
function column(text4, at) {
  return at - lineStart(text4, at);
}
__name(column, "column");
function render(_doc, value2, style) {
  const out = new import_yaml2.Document(null);
  const node = (0, import_yaml2.isNode)(value2) ? value2 : out.createNode(value2);
  if (style === "flow" && (0, import_yaml2.isCollection)(node)) {
    node.flow = true;
  }
  out.contents = node;
  return out.toString(OPTIONS).replace(/\n$/, "");
}
__name(render, "render");
function indented(text4, indent) {
  const pad = " ".repeat(indent);
  return text4.split("\n").map((line) => line === "" ? line : `${pad}${line}`).join("\n");
}
__name(indented, "indented");
function sameScalar(a, b) {
  return a.value === b.value;
}
__name(sameScalar, "sameScalar");
function asNode(value2) {
  return (0, import_yaml2.isNode)(value2) ? value2 : new import_yaml2.Document().createNode(value2);
}
__name(asNode, "asNode");
function diff(text4, before, edited, splices) {
  if (!(0, import_yaml2.isNode)(before)) {
    throw new Unsupported("not a node");
  }
  const after = asNode(edited);
  if ((0, import_yaml2.isScalar)(before) && (0, import_yaml2.isScalar)(after)) {
    if (!sameScalar(before, after)) {
      const [start, end] = rangeOf(before);
      if (before.type === "BLOCK_FOLDED" || before.type === "BLOCK_LITERAL") {
        throw new Unsupported("a block scalar changed");
      }
      const value2 = render(new import_yaml2.Document(), after.value, "flow");
      const gap = start === end && text4[start - 1] === ":" ? " " : "";
      splices.push({ start, end, text: `${gap}${value2}` });
    }
    return;
  }
  if ((0, import_yaml2.isMap)(before) && (0, import_yaml2.isMap)(after)) {
    diffMap(text4, before, after, splices);
    return;
  }
  if ((0, import_yaml2.isSeq)(before) && (0, import_yaml2.isSeq)(after)) {
    diffSeq(text4, before, after, splices);
    return;
  }
  replace(text4, before, after, splices);
}
__name(diff, "diff");
function replace(text4, before, after, splices) {
  const [start, end] = rangeOf(before);
  const flow = !(0, import_yaml2.isCollection)(before) || before.flow === true;
  if ((0, import_yaml2.isCollection)(after) && !flow) {
    const body = indented(render(new import_yaml2.Document(), after, "block"), column(text4, start)).trimStart();
    splices.push({ start, end, text: `${body}
` });
    return;
  }
  if ((0, import_yaml2.isCollection)(after) && (0, import_yaml2.isScalar)(before) && after.flow !== true && after.items.length > 0) {
    const key = lineStart(text4, start);
    const indent = (text4.slice(key).match(/^ */)?.[0].length ?? 0) + 2;
    const body = indented(render(new import_yaml2.Document(), after, "block"), indent);
    splices.push({ start, end, text: `
${body}` });
    if (text4[start - 1] === " ") {
      splices[splices.length - 1] = { start: start - 1, end, text: `
${body}` };
    }
    return;
  }
  splices.push({ start, end, text: render(new import_yaml2.Document(), after, "flow") });
}
__name(replace, "replace");
function diffMap(text4, before, after, splices) {
  const old = new Map(before.items.map((pair) => [keyOf(pair), pair]));
  const now = new Map(after.items.map((pair) => [keyOf(pair), pair]));
  if (after.items.length === 0 && before.items.length > 0) {
    replace(text4, before, after, splices);
    return;
  }
  for (const [key, pair] of old) {
    const kept = now.get(key);
    if (kept === void 0) {
      splices.push(removePair(text4, before, pair));
      continue;
    }
    if ((0, import_yaml2.isNode)(pair.value)) {
      diff(text4, pair.value, kept.value, splices);
    } else if (kept.value !== null && kept.value !== void 0) {
      throw new Unsupported("a value where there was none");
    }
  }
  const added = after.items.filter((pair) => !old.has(keyOf(pair)));
  if (added.length === 0) {
    return;
  }
  if (before.items.length === 0) {
    replace(text4, before, after, splices);
    return;
  }
  const doc = new import_yaml2.Document();
  if (before.flow === true) {
    const [, end] = rangeOf(before);
    const close = text4.lastIndexOf("}", end - 1);
    if (close === -1) {
      throw new Unsupported("a flow map without its brace");
    }
    const inner = added.map((pair) => {
      const map3 = doc.createNode({});
      map3.items.push(pair);
      map3.flow = true;
      return render(doc, map3, "flow").replace(/^\{\s*/, "").replace(/\s*\}$/, "");
    });
    const padded = /\s$/.test(text4.slice(0, close)) && text4[close - 1] !== "{";
    const head2 = text4.slice(0, close).trimEnd();
    const start = head2.length;
    splices.push({
      start,
      end: close,
      text: `${head2.endsWith("{") ? "" : ","} ${inner.join(", ")}${padded ? " " : ""}`
    });
    return;
  }
  const first = before.items[0];
  const last = before.items[before.items.length - 1];
  if (first === void 0 || last === void 0 || !(0, import_yaml2.isNode)(first.key)) {
    throw new Unsupported("a map without keys in place");
  }
  const indent = column(text4, rangeOf(first.key)[0]);
  const lastEnd = (0, import_yaml2.isNode)(last.value) ? rangeOf(last.value)[1] : rangeOf(last.key)[1];
  const at = nextLine(text4, lastEnd);
  const map2 = doc.createNode({});
  for (const pair of added) {
    map2.items.push(pair);
  }
  const body = indented(render(doc, map2, "block"), indent);
  splices.push({
    start: at,
    end: at,
    text: `${at === text4.length && !text4.endsWith("\n") ? "\n" : ""}${body}
`
  });
}
__name(diffMap, "diffMap");
function removePair(text4, map2, pair) {
  if (!(0, import_yaml2.isNode)(pair.key)) {
    throw new Unsupported("a key that is no node");
  }
  const start = rangeOf(pair.key)[0];
  const end = (0, import_yaml2.isNode)(pair.value) ? rangeOf(pair.value)[1] : rangeOf(pair.key)[1];
  if (map2.flow === true) {
    const after = /^\s*,\s*/.exec(text4.slice(end));
    if (after !== null) {
      return { start, end: end + after[0].length, text: "" };
    }
    const before = /,\s*$/.exec(text4.slice(0, start));
    return { start: before === null ? start : start - before[0].length, end, text: "" };
  }
  return { start: lineStart(text4, start), end: nextLine(text4, end), text: "" };
}
__name(removePair, "removePair");
function diffSeq(text4, before, after, splices) {
  const common = Math.min(before.items.length, after.items.length);
  if (after.items.length < before.items.length || before.items.length === 0) {
    replace(text4, before, after, splices);
    return;
  }
  for (let i = 0; i < common; i++) {
    diff(text4, before.items[i], after.items[i], splices);
  }
  const added = after.items.slice(common);
  if (added.length === 0) {
    return;
  }
  const doc = new import_yaml2.Document();
  if (before.flow === true) {
    const [, end2] = rangeOf(before);
    const close = text4.lastIndexOf("]", end2 - 1);
    if (close === -1) {
      throw new Unsupported("a flow list without its bracket");
    }
    const head2 = text4.slice(0, close).trimEnd();
    const padded = close > head2.length;
    splices.push({
      start: head2.length,
      end: close,
      text: `, ${added.map((item) => render(doc, item, "flow")).join(", ")}${padded ? " " : ""}`
    });
    return;
  }
  const [start, end] = rangeOf(before);
  const indent = column(text4, start);
  const at = nextLine(text4, end);
  const list3 = doc.createNode([]);
  for (const item of added) {
    list3.items.push(item);
  }
  const body = indented(render(doc, list3, "block"), indent);
  splices.push({
    start: at,
    end: at,
    text: `${at === text4.length && !text4.endsWith("\n") ? "\n" : ""}${body}
`
  });
}
__name(diffSeq, "diffSeq");

// src/shared/envoy.ts
var ACCOUNT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

// src/shared/exclude.ts
var MESSAGE_KINDS = [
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
var EXCLUDE_SENDERS = ["bots"];
var KEYS2 = ["chats", "senders", "kinds"];
function isMap3(value2) {
  return value2 !== null && typeof value2 === "object" && !Array.isArray(value2);
}
__name(isMap3, "isMap");
function list(value2, where, what) {
  if (value2 === void 0 || value2 === null) {
    return [];
  }
  if (!Array.isArray(value2)) {
    throw new Error(`${where} must be a list of ${what}`);
  }
  return value2;
}
__name(list, "list");
function parseExclude(value2, where) {
  if (value2 === void 0 || value2 === null) {
    return void 0;
  }
  if (!isMap3(value2)) {
    throw new Error(`${where} must be a map with chats, senders and kinds`);
  }
  for (const key of Object.keys(value2)) {
    if (!KEYS2.includes(key)) {
      throw new Error(`${where}.${key} is not a key here (known: ${KEYS2.join(", ")})`);
    }
  }
  const chatIds = [];
  const usernames = [];
  for (const [index, chat] of list(
    value2.chats,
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
  const senders = list(value2.senders, `${where}.senders`, EXCLUDE_SENDERS.join(", "));
  for (const sender of senders) {
    if (!EXCLUDE_SENDERS.includes(sender)) {
      throw new Error(
        `${where}.senders: ${String(sender)} is not one of ${EXCLUDE_SENDERS.join(", ")}`
      );
    }
  }
  const known2 = [...MESSAGE_KINDS, "other"];
  const kinds = list(value2.kinds, `${where}.kinds`, "message kinds");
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
__name(parseExclude, "parseExclude");

// src/shared/guard.ts
var GUARD_DECISIONS = ["approve", "decline", "queue"];
var GUARD_ROUTES = ["deterministic", "triage"];
var GUARD_SOURCE_KEYS = ["owner-invited", "link", "direct"];
var DEFAULT_GUARD_MAX_PER_MINUTE = 20;

// src/shared/inline.ts
var INLINE_APPS_OFFERS = ["open", "share", "both"];
var INLINE_ANY_TYPES = ["static", "command", "apps"];
var DEFAULT_INLINE_CACHE_MS = 3e4;
var MAX_INLINE_RESULTS = 50;
var MAX_INLINE_CACHE_MS = 36e5;
var INLINE_FEEDBACK_VALUES = [0, 1, 10, 100, 1e3];
var INLINE_KEYWORD = /^[a-z0-9_-]{1,32}$/;
var MAX_PLACEHOLDER = 256;
var MAX_TITLE2 = 256;
var MAX_MESSAGE = 4096;
var KEYS3 = [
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
var COMMON_KEYS = ["type", "description", "access"];
var TYPE_KEYS = {
  static: ["results"],
  apps: ["offer"],
  stickers: ["pack", "limit"],
  command: ["command"]
};
var RESULT_KEYS = ["title", "description", "text", "format", "url", "button", "thumbnail"];
var LATER_TYPES = {
  model: "model answers are deferred (docs/design/inline-mode.md, section 6)"
};
function parseInlineConfig(value2, where, options = {}) {
  const map2 = expectMap(value2, where);
  rejectUnknown(map2, KEYS3, where);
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
__name(parseInlineConfig, "parseInlineConfig");
function checkInlineMenu(config, where) {
  if (typeof config.menu === "string" && !config.handlers.has(config.menu)) {
    throw new Error(
      `${where}.menu: ${config.menu} is not the keyword of a handler (menu must be true, false or a handler's keyword)`
    );
  }
}
__name(checkInlineMenu, "checkInlineMenu");
function parseHandler(keyword, value2, where) {
  const map2 = expectMap(value2, where);
  const type = map2.type;
  if (typeof type === "string" && LATER_TYPES[type] !== void 0) {
    throw new Error(`${where}: type ${type} is not supported yet: ${LATER_TYPES[type]}`);
  }
  if (typeof type !== "string" || TYPE_KEYS[type] === void 0) {
    throw new Error(`${where}.type must be one of ${Object.keys(TYPE_KEYS).join(", ")}`);
  }
  rejectUnknown(map2, [...COMMON_KEYS, ...TYPE_KEYS[type]], where);
  const description = map2.description;
  if (description !== void 0 && (typeof description !== "string" || description.length > MAX_TITLE2)) {
    throw new Error(`${where}.description must be text of at most ${MAX_TITLE2} characters`);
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
      const command = map2.command;
      if (typeof command !== "string" || !/^[a-z0-9_]{1,32}$/.test(command)) {
        throw new Error(`${where}.command must name a command handled by code (commands:)`);
      }
      return { ...common, type, command };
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
__name(parseHandler, "parseHandler");
function parseResult(value2, where) {
  const map2 = expectMap(value2, where);
  rejectUnknown(map2, RESULT_KEYS, where);
  const title = text(map2.title, `${where}.title`, MAX_TITLE2);
  const description = map2.description === void 0 ? void 0 : text(map2.description, `${where}.description`, MAX_TITLE2);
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
__name(parseResult, "parseResult");
function parseAccess2(value2, where) {
  if (value2 === void 0 || value2 === "access") {
    return "access";
  }
  if (value2 === "owner" || value2 === "any") {
    return value2;
  }
  if (Array.isArray(value2) && value2.length > 0 && value2.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)) {
    return { users: [...new Set(value2)] };
  }
  throw new Error(`${where} must be owner, access, any, or a list of Telegram user ids`);
}
__name(parseAccess2, "parseAccess");
function parseCache(value2, where) {
  const match = typeof value2 === "string" ? /^\s*(\d+)\s*([sm])\s*$/i.exec(value2) : null;
  const amount = Number(match?.[1]);
  const ms = amount * (match?.[2]?.toLowerCase() === "m" ? 6e4 : 1e3);
  if (match === null || !Number.isSafeInteger(amount) || ms > MAX_INLINE_CACHE_MS) {
    throw new Error(`${where} must be a duration such as 0s, 30s or 5m, at most 60m`);
  }
  return ms;
}
__name(parseCache, "parseCache");
function flag(value2, where) {
  if (value2 === void 0) {
    return false;
  }
  if (typeof value2 !== "boolean") {
    throw new Error(`${where} must be true or false`);
  }
  return value2;
}
__name(flag, "flag");
function text(value2, where, max) {
  if (typeof value2 !== "string" || value2.trim() === "" || value2.length > max) {
    throw new Error(`${where} must be text of 1-${max} characters`);
  }
  return value2;
}
__name(text, "text");
function linkUrl(value2, where) {
  if (typeof value2 === "string") {
    try {
      const url = new URL(value2);
      if (url.protocol === "https:" || url.protocol === "http:" || url.protocol === "tg:") {
        return value2;
      }
    } catch {
    }
  }
  throw new Error(`${where} must be an http(s) or tg: link`);
}
__name(linkUrl, "linkUrl");
function expectMap(value2, where) {
  if (value2 === null || typeof value2 !== "object" || Array.isArray(value2)) {
    throw new Error(`${where} must be a map`);
  }
  return value2;
}
__name(expectMap, "expectMap");
function rejectUnknown(map2, keys, where) {
  checkUnknownKeys(map2, keys, where, (message) => new Error(message));
}
__name(rejectUnknown, "rejectUnknown");

// src/shared/join-source.ts
var JOIN_SOURCE_KINDS = [
  "added",
  "link",
  "request",
  "folder",
  "direct"
];
var OWNER_INVITED = "owner-invited";
var WELCOME_SOURCE_KEYS = [
  ...JOIN_SOURCE_KINDS,
  OWNER_INVITED
];

// src/shared/one-shot-links.ts
var MINUTE_MS = 6e4;
var HOUR_MS = 60 * MINUTE_MS;
var DAY_MS2 = 24 * HOUR_MS;
var DEFAULT_UPLOAD_MAX_BYTES = 2 * 1024 ** 3;
var MAX_UPLOAD_MAX_BYTES = 20 * 1024 ** 3;
var DEFAULT_KEEP_UPLOADS_MS = 14 * DAY_MS2;
var MIN_LINK_EXPIRY_MS = 5 * MINUTE_MS;
var MAX_LINK_EXPIRY_MS = 7 * DAY_MS2;
var LINK_RECORD_GRACE_MS = 7 * DAY_MS2;
var SECRET_MAX_BYTES = 64 * 1024;
var DEFAULT_SECRET_EXPIRY_MS = 30 * MINUTE_MS;

// src/shared/reactions.ts
var REACTION_EMOJI = [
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
function isReactionEmoji(emoji) {
  return REACTION_EMOJI.includes(emoji);
}
__name(isReactionEmoji, "isReactionEmoji");

// src/shared/sandboxes.ts
var DIGEST_MAX_AGE_MS = 7 * 24 * 60 * 6e4;
var DIGEST_MAX_TURNS = 50;
var PROFILE_NAME = /^[a-z][a-z0-9-]{0,31}$/;
var REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
var ROLE_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
var MODEL_PATTERN = /^[A-Za-z0-9._:[\]*?-]{1,100}$/;
var PROFILE_KEYS = [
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
var CREATOR_KEYS = ["name", "sandbox", "instructions", "instructions-file", "repos", "roles"];
var SANDBOX_GITHUB_APP_MOVED = "github-app is no longer set on sandbox profiles or creators: bind the App to a role (roles.<role>.github-app) and give the role here with roles: [<role>]";
function isMap4(value2) {
  return value2 !== null && typeof value2 === "object" && !Array.isArray(value2);
}
__name(isMap4, "isMap");
function map(value2, where, help) {
  if (!isMap4(value2)) {
    help.fail(`${where} must be a mapping`);
  }
  return value2;
}
__name(map, "map");
function known(value2, keys, where, help) {
  if (Object.hasOwn(value2, "github-app") && !keys.includes("github-app")) {
    help.fail(`${where}: ${SANDBOX_GITHUB_APP_MOVED}`);
  }
  for (const key of Object.keys(value2)) {
    if (!keys.includes(key)) {
      help.fail(`${where}: unknown key ${key} (known: ${keys.join(", ")})`);
    }
  }
}
__name(known, "known");
function list2(value2, where, help) {
  if (value2 === void 0 || value2 === null) {
    return [];
  }
  if (!Array.isArray(value2)) {
    help.fail(`${where} must be a list`);
  }
  return value2;
}
__name(list2, "list");
function text2(value2, where, help, pattern) {
  if (value2 === void 0 || value2 === null) {
    return void 0;
  }
  if (typeof value2 !== "string" || value2.trim() === "") {
    help.fail(`${where} must be text`);
  }
  const trimmed = value2.trim();
  if (pattern !== void 0 && !pattern.test(trimmed)) {
    help.fail(`${where}: "${trimmed}" is not valid`);
  }
  return trimmed;
}
__name(text2, "text");
function flag2(value2, where, help) {
  if (value2 === void 0 || value2 === null) {
    return false;
  }
  if (typeof value2 !== "boolean") {
    help.fail(`${where} must be true or false`);
  }
  return value2;
}
__name(flag2, "flag");
function repos(value2, where, help) {
  return list2(value2, where, help).map((item, index) => {
    const repo = text2(item, `${where}[${index}]`, help, REPO);
    if (repo === void 0) {
      help.fail(`${where}[${index}] must be a repository, owner/name`);
    }
    return repo;
  });
}
__name(repos, "repos");
function roles(value2, where, help) {
  const given = list2(value2, where, help).map((item, index) => {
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
__name(roles, "roles");
function chatId(value2, where, help) {
  if (typeof value2 !== "number" || !Number.isSafeInteger(value2) || value2 === 0) {
    help.fail(`${where} must be a chat id (a group's is negative)`);
  }
  return value2;
}
__name(chatId, "chatId");
function parseModels(value2, where, help) {
  const filter = map(value2, where, help);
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
__name(parseModels, "parseModels");
function parseDigest(value2, where, help) {
  const digest = map(value2, where, help);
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
__name(parseDigest, "parseDigest");
function parseApps2(value2, where, help) {
  const apps = map(value2, where, help);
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
__name(parseApps2, "parseApps");
function parseProfile(name, value2, where, help) {
  if (!PROFILE_NAME.test(name)) {
    help.fail(`${where}: profile names are lower-case letters, digits and -, from a letter`);
  }
  const profile = value2 === null ? {} : map(value2, where, help);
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
    ...profile.apps !== void 0 && profile.apps !== null && { apps: parseApps2(profile.apps, `${where}.apps`, help) },
    ...profile.socket !== void 0 && profile.socket !== null && { socket: help.socket(profile.socket, `${where}.socket`) }
  };
}
__name(parseProfile, "parseProfile");
function parseCreator(key, value2, where, help) {
  const id = Number(key);
  if (!/^\d{1,15}$/.test(key) || !Number.isSafeInteger(id) || id <= 0) {
    help.fail(`${where}: creators are keyed by their Telegram user id`);
  }
  const creator = map(value2, where, help);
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
__name(parseCreator, "parseCreator");
function parseSandboxes(creatorsValue, sandboxesValue, where, ownerId, help) {
  const noCreators = creatorsValue === void 0 || creatorsValue === null;
  const noProfiles = sandboxesValue === void 0 || sandboxesValue === null;
  if (noCreators && noProfiles) {
    return void 0;
  }
  const profiles = /* @__PURE__ */ new Map();
  if (!noProfiles) {
    for (const [name, value2] of Object.entries(map(sandboxesValue, `${where}.sandboxes`, help))) {
      profiles.set(name, parseProfile(name, value2, `${where}.sandboxes.${name}`, help));
    }
  }
  const creators = /* @__PURE__ */ new Map();
  if (!noCreators) {
    for (const [key, value2] of Object.entries(map(creatorsValue, `${where}.creators`, help))) {
      const at = `${where}.creators.${key}`;
      const creator = parseCreator(key, value2, at, help);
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
__name(parseSandboxes, "parseSandboxes");

// src/shared/schedule.ts
var ScheduleError = class extends Error {
  static {
    __name(this, "ScheduleError");
  }
};
var MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
var WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
var MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
var FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of the month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: MONTHS },
  // 7 is Sunday too.
  { name: "day of the week", min: 0, max: 7, names: WEEKDAYS }
];
function numberOf(text4, field) {
  const named = field.names?.indexOf(text4.toLowerCase()) ?? -1;
  const value2 = named >= 0 ? named + field.min : /^\d{1,2}$/.test(text4) ? Number(text4) : Number.NaN;
  if (!(value2 >= field.min && value2 <= field.max)) {
    throw new ScheduleError(
      `the ${field.name} field takes ${field.min} to ${field.max}, not "${text4}"`
    );
  }
  return value2;
}
__name(numberOf, "numberOf");
function parseField(text4, field) {
  const values = /* @__PURE__ */ new Set();
  for (const part of text4.split(",")) {
    const [range, step, ...extra] = part.split("/");
    if (range === void 0 || range === "" || extra.length > 0) {
      throw new ScheduleError(`the ${field.name} field can't be read: "${text4}"`);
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
        throw new ScheduleError(`the ${field.name} field can't be read: "${text4}"`);
      }
      from = numberOf(first, field);
      to = last !== void 0 ? numberOf(last, field) : step !== void 0 ? field.max : from;
      if (to < from) {
        throw new ScheduleError(`the ${field.name} field's range goes backwards: "${range}"`);
      }
    }
    for (let value2 = from; value2 <= to; value2 += every) {
      values.add(value2);
    }
  }
  return values;
}
__name(parseField, "parseField");
function parseSchedule(text4, timezone) {
  const fields = text4.trim().split(/\s+/);
  if (fields.length !== FIELDS.length) {
    throw new ScheduleError(
      `"${text4}" must have five fields: minute, hour, day of the month, month, day of the week`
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
      throw new ScheduleError(`"${text4}" names a day that never comes`);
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
__name(parseSchedule, "parseSchedule");
var DAY_MINUTES = 24 * 60;

// src/shared/secretary.ts
var DEFAULT_SECRETARY_ROLE = "secretary";
var DEFAULT_SECRETARY_REFUSAL = "Hello! This bot is a personal assistant for its owner's own account and can't work for other accounts. Please disconnect it in Settings > Chat Automation (Telegram Business). Thank you!";
var BUSINESS_REPLY_WINDOW_MS = 24 * 60 * 60 * 1e3;

// src/shared/session-filter.ts
var FILTER_KEYS = [
  "os",
  "arch",
  "harness",
  "mode",
  "service",
  "model",
  "capability"
];
var VALUE = /^[^\s=,|]{1,64}$/;
var MAX_CONDITIONS = 16;
function parseFilter(value2, where) {
  const parts = [];
  const add = /* @__PURE__ */ __name((text4, at) => {
    if (typeof text4 !== "string") {
      throw new Error(`${at} must be conditions such as os=darwin or capability=xcode`);
    }
    parts.push(...text4.split(","));
  }, "add");
  if (Array.isArray(value2)) {
    for (const [index, item] of value2.entries()) {
      add(item, `${where}[${index}]`);
    }
  } else {
    add(value2, where);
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
__name(parseFilter, "parseFilter");

// src/shared/share.ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";
var run = promisify(execFile);
var SHARE_ENTRY = /^[A-Za-z0-9_*][A-Za-z0-9_.*-]{0,63}(?:@[A-Za-z0-9*][A-Za-z0-9.*-]{0,252})?$/;
function globMatches(pattern, value2, flags = "") {
  const source = pattern.split("*").map((part) => part.replace(/[.\-\\^$+?()[\]{}|]/g, "\\$&")).join(".*");
  return new RegExp(`^${source}$`, flags).test(value2);
}
__name(globMatches, "globMatches");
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
__name(coveredByUsers, "coveredByUsers");
var DEFAULT_RELAY_COMMAND = "~/.local/bin/teleclaude";
var SSH_DESTINATION = /^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9_][A-Za-z0-9_.:-]*$/;

// src/shared/tags.ts
var TAG_ROUTES = ["agent", "delegate", "triage"];
var TAG_FROM = ["allowed", "all"];
var MOVED_NOTES = ["ephemeral", "public", "none"];
var TAG = /^[\p{L}\p{N}_]{1,64}$/u;
function normalizeTag(value2) {
  const tag = (value2.startsWith("#") ? value2.slice(1) : value2).toLowerCase();
  return TAG.test(tag) ? tag : void 0;
}
__name(normalizeTag, "normalizeTag");

// src/shared/topic-watch.ts
var TOPIC_EVENTS = ["message", "topic-closed", "topic-reopened", "topic-renamed"];

// src/shared/webhooks.ts
var LOOPBACK_HOSTS = ["127.0.0.1", "::1", "localhost"];
var GITHUB_WEBHOOK_PATH = "/webhooks/github";
var MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;

// src/shared/welcome.ts
var WELCOME_LEVELS = ["owner", "allowed", "stranger"];
var WELCOME_ROUTES = [
  "deterministic",
  "triage",
  "delegate",
  "agent"
];
var DEFAULT_WELCOME_MAX_PER_MINUTE = 5;
var MAX_WELCOME_RETENTION_MS = 48 * 60 * 60 * 1e3;
var WELCOME_PLACEHOLDERS = [
  "name",
  "first_name",
  "last_name",
  "username",
  "group",
  "added_by",
  "link_name"
];
var PLACEHOLDER = /\{(\w+)\}/g;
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
__name(unknownPlaceholders, "unknownPlaceholders");

// src/shared/widgets.ts
var WIDGET_ROUTES = ["agent", "triage", "delegate"];
var DEFAULT_WIDGETS_CONFIG = {
  default: { route: "agent" },
  types: {}
};
var WIDGET_TYPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
function isWidgetType(value2) {
  return typeof value2 === "string" && WIDGET_TYPE.test(value2);
}
__name(isWidgetType, "isWidgetType");
var WidgetError = class extends Error {
  static {
    __name(this, "WidgetError");
  }
  name = "WidgetError";
};
var HANDLER_KEYS = ROUTE_SPEC_KEYS;
var OLD_HANDLERS = {
  session: "agent",
  off: "agent",
  agent: "delegate",
  triage: "triage"
};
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
__name(parseHandlerConfig, "parseHandlerConfig");
function isMap5(value2) {
  return value2 !== null && typeof value2 === "object" && !Array.isArray(value2);
}
__name(isMap5, "isMap");
var noInstructionFiles = /* @__PURE__ */ __name((_value, where) => {
  throw new WidgetError(`${where}: instruction files need a config file to resolve them against`);
}, "noInstructionFiles");
function parseWidgetsConfig(value2, where, readInstructions = noInstructionFiles) {
  if (!isMap5(value2)) {
    throw new WidgetError(`${where} must be a map (default, types)`);
  }
  const old = Object.keys(value2).find((key) => ["handler", "model", "instructions"].includes(key));
  if (old !== void 0) {
    throw new WidgetError(
      `${where}.${old}: the default handler's settings go under default: (with route: instead of handler:)`
    );
  }
  checkUnknownKeys(value2, ["default", "types"], where, (message) => new WidgetError(message));
  let base = DEFAULT_WIDGETS_CONFIG.default;
  if (value2.default !== void 0) {
    if (!isMap5(value2.default)) {
      throw new WidgetError(`${where}.default must be a map (route, triage, delegate, ...)`);
    }
    base = parseHandlerConfig(value2.default, `${where}.default`, "agent", readInstructions);
  }
  const types = {};
  if (value2.types !== void 0) {
    if (!isMap5(value2.types)) {
      throw new WidgetError(`${where}.types must be a map of widget types`);
    }
    for (const [type, entry] of Object.entries(value2.types)) {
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
__name(parseWidgetsConfig, "parseWidgetsConfig");

// src/shared/config.ts
var BOT_NAME = /^[A-Za-z0-9_-]{1,64}$/;
var ENVIRONMENT_SECTIONS = [
  ["telegram", "production"],
  ["telegram-test", "test"]
];
function canonicalBotName(environment, name) {
  return environment === "test" ? `test:${name}` : name;
}
__name(canonicalBotName, "canonicalBotName");
function botFileKey(environment, name) {
  return environment === "test" ? `test.${name}` : name;
}
__name(botFileKey, "botFileKey");
var TOKEN = /^\d+:[A-Za-z0-9_-]{20,}$/;
var DEFAULT_API_ROOT = "https://api.telegram.org";
var TENANT_KEY = /^t_[A-Za-z0-9-]{1,64}_[A-Za-z0-9_-]{43,}$/;
var DAY_MS3 = 24 * 60 * 60 * 1e3;
var DEFAULT_STALE_AFTER_MS = 10 * 60 * 1e3;
var DEFAULT_RETENTION_MS = 7 * DAY_MS3;
var DURATION_UNITS = {
  h: 60 * 60 * 1e3,
  d: DAY_MS3,
  w: 7 * DAY_MS3,
  m: 30 * DAY_MS3,
  // months, approximated as 30 days
  y: 365 * DAY_MS3
};
function parseDuration(value2, where = "duration") {
  const match = typeof value2 === "string" ? /^\s*(\d+)\s*([hdwmy])\s*$/i.exec(value2) : null;
  const amount = Number(match?.[1]);
  const unit = DURATION_UNITS[match?.[2]?.toLowerCase() ?? ""];
  if (unit === void 0 || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new ConfigError(`${where} must be a duration such as 12h, 1d, 1w, 2m (months) or 1y`);
  }
  return amount * unit;
}
__name(parseDuration, "parseDuration");
var ConfigError = class extends Error {
  static {
    __name(this, "ConfigError");
  }
  name = "ConfigError";
};
var Secret = class {
  static {
    __name(this, "Secret");
  }
  #value;
  constructor(value2) {
    this.#value = value2;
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
function parseLazyBackfill(value2, where) {
  if (value2 === false || value2 === "off") {
    return { on: false };
  }
  if (value2 === "full") {
    return { on: true };
  }
  if (typeof value2 === "string" && /^\s*\d+\s*[hdwmy]\s*$/i.test(value2)) {
    return { on: true, spanMs: parseDuration(value2, where) };
  }
  throw new ConfigError(`${where} must be off, full, or a span such as 3m or 1y`);
}
__name(parseLazyBackfill, "parseLazyBackfill");
function parseBotEnvoy(value2, where) {
  if (value2 === void 0 || value2 === null) {
    return void 0;
  }
  if (typeof value2 !== "object" || Array.isArray(value2)) {
    throw new ConfigError(`${where} must be a mapping (account: <name>)`);
  }
  const entry = value2;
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
__name(parseBotEnvoy, "parseBotEnvoy");
var STRANGER_ROUTES = ["refuse", "ignore"];
var DEFAULT_STRANGERS = {
  route: "refuse",
  ratePerHour: 3,
  askOwner: true,
  groups: /* @__PURE__ */ new Map()
};
var DEFAULT_STATUS_MESSAGE = {
  enabled: true,
  pin: true,
  disconnectedAfterMs: 10 * 60 * 1e3
};
var DEFAULT_DELIVER_EDITS = {
  debounceMs: 30 * 1e3,
  model: "haiku"
};
var DEFAULT_PEER_LIMITS = { ratePerMinute: 10, maxChain: 6 };
var ALERT_KINDS = [
  "polling",
  "telegram-errors",
  "transcription",
  "store"
];
var DEFAULT_ALERTS = {
  kinds: { polling: true, "telegram-errors": true, transcription: true, store: true },
  cooldownMs: 30 * 60 * 1e3
};
var DEFAULT_PERMISSION_RELAY_TIMEOUT_MS = 10 * 60 * 1e3;
var PINS_FROM = ["owner", "allowed", "anyone"];
var DEFAULT_USAGE_RETENTION_MS = 365 * DAY_MS3;
function parsePinnedRetention(value2, where) {
  if (value2 === void 0 || value2 === "forever") {
    return void 0;
  }
  return parseDuration(value2, where);
}
__name(parsePinnedRetention, "parsePinnedRetention");
function parsePinsFrom(value2, where) {
  if (value2 === void 0) {
    return "allowed";
  }
  if (typeof value2 !== "string" || !PINS_FROM.includes(value2)) {
    throw new ConfigError(`${where} must be one of ${PINS_FROM.join(", ")}`);
  }
  return value2;
}
__name(parsePinsFrom, "parsePinsFrom");
var DEFAULT_KEEP_REACTION = "\u270D";
function parseKeepReaction(value2, where) {
  if (value2 === void 0 || value2 === false || value2 === "off") {
    return void 0;
  }
  if (value2 === true) {
    return DEFAULT_KEEP_REACTION;
  }
  const emoji = typeof value2 === "string" ? value2.trim().replaceAll("\uFE0F", "") : "";
  if (!isReactionEmoji(emoji) && !/^custom:\d+$/.test(emoji)) {
    throw new ConfigError(
      `${where} must be one of Telegram's reaction emoji (such as "${DEFAULT_KEEP_REACTION}"; \u{1F4CC} is not one), custom:<id> for a custom emoji, true or off`
    );
  }
  return emoji;
}
__name(parseKeepReaction, "parseKeepReaction");
function parseWidgets(value2, where, baseDir) {
  try {
    return parseWidgetsConfig(value2, where, (file, at) => readInstructionsFile(file, at, baseDir));
  } catch (error) {
    if (error instanceof WidgetError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
}
__name(parseWidgets, "parseWidgets");
var CONFIRM_POLICIES = ["destructive", "always", "never"];
var DEFAULT_TELEMETRY = {
  logLevel: "info",
  includeNames: false,
  includeUserIds: false,
  logMaxBytes: 5 * 1024 * 1024,
  logFiles: 3,
  metrics: true,
  metricsIntervalMs: 3e4,
  traces: false
};
function parseInterval(value2, where) {
  let seconds;
  if (typeof value2 === "number" && Number.isFinite(value2)) {
    seconds = value2;
  } else if (typeof value2 === "string") {
    const match = /^\s*(\d+)\s*(s|sec|min)?\s*$/i.exec(value2);
    if (match !== null) {
      seconds = Number(match[1]) * ((match[2] ?? "s").toLowerCase() === "min" ? 60 : 1);
    }
  }
  if (seconds === void 0 || seconds < 5 || seconds > 3600) {
    throw new ConfigError(`${where} must be an interval from 5s to 60min, such as 30s or 2min`);
  }
  return Math.round(seconds * 1e3);
}
__name(parseInterval, "parseInterval");
var LOG_LEVELS = ["debug", "info", "warn", "error"];
function parseSize(value2, where) {
  if (typeof value2 === "number" && Number.isSafeInteger(value2) && value2 >= 64 * 1024) {
    return value2;
  }
  const match = typeof value2 === "string" ? /^\s*(\d+)\s*(KiB|MiB|GiB|K|M|G)?\s*$/i.exec(value2) : null;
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
__name(parseSize, "parseSize");
function parseTelemetry(value2, base, where) {
  const map2 = expectMap2(value2, where);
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
  const out = { ...base };
  if (map2.dir !== void 0) {
    if (typeof map2.dir !== "string" || map2.dir.trim() === "") {
      throw new ConfigError(`${where}.dir must be a folder path`);
    }
    const dir = expandHome(map2.dir.trim());
    if (!path.isAbsolute(dir)) {
      throw new ConfigError(`${where}.dir must be absolute (or start with ~/)`);
    }
    out.dir = dir;
  }
  if (map2["log-level"] !== void 0) {
    if (typeof map2["log-level"] !== "string" || !LOG_LEVELS.includes(map2["log-level"])) {
      throw new ConfigError(`${where}.log-level must be one of ${LOG_LEVELS.join(", ")}`);
    }
    out.logLevel = map2["log-level"];
  }
  if (map2["include-names"] !== void 0) {
    if (typeof map2["include-names"] !== "boolean") {
      throw new ConfigError(`${where}.include-names must be true or false`);
    }
    out.includeNames = map2["include-names"];
  }
  if (map2["include-user-ids"] !== void 0) {
    if (typeof map2["include-user-ids"] !== "boolean") {
      throw new ConfigError(`${where}.include-user-ids must be true or false`);
    }
    out.includeUserIds = map2["include-user-ids"];
  }
  if (map2["log-max-size"] !== void 0) {
    out.logMaxBytes = parseSize(map2["log-max-size"], `${where}.log-max-size`);
  }
  if (map2["log-files"] !== void 0) {
    const files = map2["log-files"];
    if (typeof files !== "number" || !Number.isSafeInteger(files) || files < 0 || files > 20) {
      throw new ConfigError(`${where}.log-files must be a whole number from 0 to 20`);
    }
    out.logFiles = files;
  }
  for (const key of ["metrics", "traces"]) {
    if (map2[key] !== void 0) {
      if (typeof map2[key] !== "boolean") {
        throw new ConfigError(`${where}.${key} must be true or false`);
      }
      out[key] = map2[key];
    }
  }
  if (map2["metrics-interval"] !== void 0) {
    out.metricsIntervalMs = parseInterval(map2["metrics-interval"], `${where}.metrics-interval`);
  }
  return out;
}
__name(parseTelemetry, "parseTelemetry");
function parseConfirm(value2, where) {
  if (typeof value2 !== "string" || !CONFIRM_POLICIES.includes(value2)) {
    throw new ConfigError(`${where} must be one of ${CONFIRM_POLICIES.join(", ")}`);
  }
  return value2;
}
__name(parseConfirm, "parseConfirm");
function parseDmTopics(value2, where) {
  if (value2 === void 0 || value2 === true) {
    return true;
  }
  if (value2 === false) {
    return false;
  }
  if (typeof value2 === "object" && value2 !== null && !Array.isArray(value2)) {
    const entries = Object.entries(value2);
    for (const [key, item] of entries) {
      if (key !== "status") {
        throw new ConfigError(`${where}: dm-topics has an unknown key: ${key}`);
      }
      if (typeof item !== "boolean") {
        throw new ConfigError(`${where}: dm-topics.status must be true or false`);
      }
    }
    return value2.status === false ? { status: false } : true;
  }
  throw new ConfigError(`${where}: dm-topics must be true, false or a map (status: false)`);
}
__name(parseDmTopics, "parseDmTopics");
var DEFAULT_TRANSCRIBE_VENV = "~/.local/share/teleclaude/whisper";
var DEFAULT_TRANSCRIBE_MODEL = "large-v3-turbo";
var DEFAULT_TRANSCRIBE_MAX_DURATION_MS = 10 * 60 * 1e3;
var DEFAULT_TRANSCRIBE_TIMEOUT_MS = 5 * 60 * 1e3;
function parseCommandWhere(value2, at) {
  const kinds = Array.isArray(value2) ? value2 : [value2];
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
__name(parseCommandWhere, "parseCommandWhere");
var JOB_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
var COMMAND_NAME = /^[a-z0-9_]{1,32}$/;
var RESERVED_COMMANDS = [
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
function parseBotCustody(value2, where) {
  if (value2 === void 0 || value2 === null) {
    return void 0;
  }
  if (typeof value2 !== "object" || Array.isArray(value2)) {
    throw new ConfigError(`${where} must be a mapping (plans: [...])`);
  }
  const entry = value2;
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
__name(parseBotCustody, "parseBotCustody");
function isReservedCommand(name) {
  return RESERVED_COMMANDS.includes(name);
}
__name(isReservedCommand, "isReservedCommand");
var DEFAULT_START_DESCRIPTION = "Start talking to the bot";
var DELEGATE_MODES = [
  "off",
  "triage",
  "delegate",
  "delegate+triage"
];
var OLD_DELEGATE_MODES = {
  agent: "delegate",
  "agent+triage": "delegate+triage"
};
var DEFAULT_TRIAGE_HISTORY = { withinMs: 5 * 6e4, max: 10 };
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
    for (const [name, value2] of Object.entries(entries)) {
      const where = `${managed.source}: ${section}.${name}`;
      const entry = expectMap2(value2, where);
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
__name(mergeManaged, "mergeManaged");
function parseConfig(text4, source = "config", managed, options = {}) {
  const { value: value2, warnings, scoped } = collectUnknownKeys(
    () => parseConfigBody(text4, source, managed, options)
  );
  return warnings.length === 0 ? value2 : { ...value2, warnings, ...scoped.size > 0 && { botWarnings: scoped } };
}
__name(parseConfig, "parseConfig");
function parseConfigBody(text4, source, managed, options) {
  const readSettings = options.readFile ?? readSettingsFile;
  let raw;
  try {
    raw = (0, import_yaml4.parse)(text4);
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
    for (const [name, value2] of Object.entries(telegram)) {
      const where = `${source}: ${section}.${name}`;
      const canonical = canonicalBotName(environment, name);
      const outerScope = setWarningScope(canonical);
      try {
        if (!BOT_NAME.test(name)) {
          throw new ConfigError(`${where}: bot names may contain only letters, digits, _ and -`);
        }
        const settings = withSettings(expectMap2(value2, where), where, source, readSettings);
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
        const watch = bot.watch === void 0 || bot.watch === null ? void 0 : parseWatch(bot.watch, `${where}.watch`, baseOf("watch"));
        const apps = bot.apps === void 0 || bot.apps === null ? void 0 : parseApps3(bot.apps, `${where}.apps`, baseOf("apps"));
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
        for (const repoWatch of (watch?.github?.repos ?? []).flatMap((entry) => [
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
        const webhookRepo2 = watch?.github?.repos.find((repo) => !isPolled(repo));
        if (webhookRepo2 !== void 0 && webhooks?.github === void 0) {
          throw new ConfigError(
            `${where}.watch.github.repos.${webhookRepo2.repo}: source webhook needs webhooks.github with a secret for this bot`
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
          const code2 = commands.get(handler.command)?.code;
          if (code2 === void 0) {
            throw new ConfigError(
              `${where}.inline.handlers.${handler.keyword}: ${handler.command} is not a command handled by code in ${where}.commands`
            );
          }
          if (handler.access === "any" && code2.access !== "any") {
            throw new ConfigError(
              `${where}.inline.handlers.${handler.keyword}: access any needs ${where}.commands.${handler.command}.access: any too`
            );
          }
        }
        for (const [name2, command] of commands) {
          if (command.inline === void 0) {
            continue;
          }
          inline2 ??= parseInlineConfig({ handlers: {} }, `${where}.inline`, { allowEmpty: true });
          const taken = inline2.handlers.get(command.inline);
          if (taken !== void 0 && !(taken.type === "command" && taken.command === name2)) {
            throw new ConfigError(
              `${where}.commands.${name2}.inline: the keyword ${command.inline} is already a handler in ${where}.inline.handlers`
            );
          }
          if (taken === void 0) {
            inline2.handlers.set(command.inline, {
              keyword: command.inline,
              description: command.description,
              // The command's own access (handler.access) is checked when it
              // runs; a command open to anyone is open to anyone inline too.
              access: command.code?.access === "any" ? "any" : "access",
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
        const appCommand = [...commands].find(([, command]) => command.app !== void 0);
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
          socket: /* @__PURE__ */ __name((value3, at) => parseSocketPath(value3, at), "socket"),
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
          ...watch !== void 0 && { watch },
          ...webhooks !== void 0 && { webhooks },
          ...apps !== void 0 && { apps },
          ...telegramSettings !== void 0 && { telegram: telegramSettings },
          ...(() => {
            const all = withGithubSection(extensions, watch, webhooks, githubAccess, where);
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
__name(parseConfigBody, "parseConfigBody");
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
__name(checkCreatorDms, "checkCreatorDms");
function parseCommands(value2, where, baseDir) {
  const commands = parseCommandEntries(value2, where, { baseDir, apps: true });
  if (!commands.has("start")) {
    commands.set("start", { description: DEFAULT_START_DESCRIPTION });
  }
  return commands;
}
__name(parseCommands, "parseCommands");
function parseCommandEntries(value2, where, options = {}) {
  const commands = /* @__PURE__ */ new Map();
  const entries = value2 === void 0 ? {} : expectMap2(value2, where);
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
    const code2 = options.wire === true ? map2.code === void 0 ? void 0 : checkCodeSpec(map2.code, `${at}.code`) : map2.handler === void 0 ? void 0 : parseCodeCommand(map2, at, options.baseDir);
    if (options.wire !== true && map2.presses !== void 0) {
      const presses = checkPresses(map2.presses, code2?.access, `${at}.presses`);
      if (code2 !== void 0 && presses !== void 0) {
        code2.presses = presses;
      }
    }
    if (code2 !== void 0 && (name === "start" || map2.response !== void 0 || map2.photo !== void 0)) {
      throw new ConfigError(
        `${at}: a command with a handler has no response or photo (and /start has none)`
      );
    }
    if (code2 === void 0 && (map2.limits !== void 0 || map2.inline !== void 0 || map2.dialog !== void 0)) {
      throw new ConfigError(`${at}: limits, inline and dialog are for commands with a handler`);
    }
    const anyone = code2 !== void 0 ? code2.access === "any" : map2.access === "any";
    if (code2 === void 0 && map2.access !== void 0) {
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
    } else if (code2 !== void 0 && options.wire === true && map2.access !== void 0) {
      if (map2.access !== "any" || !anyone) {
        throw new ConfigError(`${at}.access must be any, as its handler's, or left out`);
      }
    }
    let usableIn;
    if (map2.where !== void 0) {
      if (code2 === void 0 && map2.response === void 0 && map2.photo === void 0 && map2.app === void 0) {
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
      if (code2 !== void 0) {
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
      ...code2 !== void 0 && { code: code2 },
      ...anyone && { access: "any" },
      ...usableIn !== void 0 && { where: usableIn },
      ...typeof inlineKeyword === "string" && { inline: inlineKeyword },
      ...session !== void 0 && { session },
      ...role !== void 0 && { role }
    });
  }
  return commands;
}
__name(parseCommandEntries, "parseCommandEntries");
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
  if (typeof run2 !== "string" || run2.trim() === "" || path.isAbsolute(run2) || run2.split(/[\\/]/).includes("..")) {
    throw new ConfigError(`${at}.run must be a file in the handler's folder`);
  }
  const file = path.join(dir, run2.trim());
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
__name(checkHandlerFiles, "checkHandlerFiles");
function checkHandlerArgs(args, at) {
  if (!Array.isArray(args) || args.length > 32 || !args.every((arg) => typeof arg === "string" && arg.length <= 1024)) {
    throw new ConfigError(`${at}.args must be a list of up to 32 texts`);
  }
  return args;
}
__name(checkHandlerArgs, "checkHandlerArgs");
function checkCodeAccess(value2, at) {
  if (value2 === void 0 || value2 === "access") {
    return "access";
  }
  if (value2 === "owner" || value2 === "any") {
    return value2;
  }
  if (Array.isArray(value2) && value2.length > 0 && value2.length <= 200 && value2.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)) {
    return value2;
  }
  throw new ConfigError(`${at} must be access, owner, any or a list of Telegram user ids`);
}
__name(checkCodeAccess, "checkCodeAccess");
function checkPresses(value2, access2, at) {
  if (value2 !== "any" && value2 !== "starter") {
    throw new ConfigError(`${at} must be starter or any`);
  }
  if (access2 !== "any") {
    throw new ConfigError(
      `${at} is only for commands with a handler (handler: {type: code}) and access: any`
    );
  }
  return value2 === "any" ? "any" : void 0;
}
__name(checkPresses, "checkPresses");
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
  if (path.isAbsolute(expanded)) {
    dir = expanded;
  } else if (baseDir !== void 0) {
    dir = path.resolve(baseDir, expanded);
  } else {
    throw new ConfigError(`${at}.handler.dir must be an absolute path (or start with ~/)`);
  }
  const run2 = checkHandlerFiles(dir, handler.run, `${at}.handler`);
  const args = checkHandlerArgs(handler.args ?? [], `${at}.handler`);
  const env = checkHandlerEnv(handler.env, `${at}.handler`);
  const access2 = checkCodeAccess(map2.access, `${at}.access`);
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
    access: access2,
    limits,
    ...dialog !== void 0 && { dialog },
    ...capabilities !== void 0 && { capabilities }
  };
}
__name(parseCodeCommand, "parseCodeCommand");
function checkCapabilities(value2, at) {
  const map2 = expectMap2(value2, at);
  rejectUnknownKeys(map2, ["calls", "chats"], at);
  const calls = map2.calls;
  if (!Array.isArray(calls) || !calls.every(
    (call) => typeof call === "string" && WIRE_CALLS.includes(call)
  )) {
    throw new ConfigError(
      `${at}.calls must list the SDK calls the program makes, of: ${WIRE_CALLS.filter((call) => call !== "log").join(", ")}`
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
__name(checkCapabilities, "checkCapabilities");
function parseJobs(value2, where, baseDir) {
  const jobs = /* @__PURE__ */ new Map();
  for (const [name, entry] of Object.entries(expectMap2(value2, where))) {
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
    const code2 = parseCodeCommand(
      { handler: map2.handler, limits: map2.limits, capabilities: map2.capabilities },
      at,
      baseDir
    );
    jobs.set(name, {
      schedule,
      ...chat !== void 0 && { chatId: chat },
      ...thread !== void 0 && { threadId: thread },
      ...map2.unjailed !== void 0 && { unjailed: map2.unjailed },
      code: { ...code2, access: "owner" }
    });
  }
  return jobs;
}
__name(parseJobs, "parseJobs");
function checkHandlerEnv(value2, at) {
  if (value2 === void 0) {
    return void 0;
  }
  const error = checkEnvNames(value2);
  if (error !== void 0) {
    throw new ConfigError(`${at}.env ${error}`);
  }
  return [...value2];
}
__name(checkHandlerEnv, "checkHandlerEnv");
function checkDialogMode(value2, at) {
  if (value2 === void 0) {
    return void 0;
  }
  if (value2 === "shared") {
    throw new ConfigError(`${at}: shared dialogues are planned, not available yet`);
  }
  if (typeof value2 !== "string" || !DIALOG_MODES.includes(value2)) {
    throw new ConfigError(`${at} must be restart (the default) or concurrent`);
  }
  return value2;
}
__name(checkDialogMode, "checkDialogMode");
function checkCodeSpec(value2, at) {
  const map2 = expectMap2(value2, at);
  rejectUnknownKeys(map2, ["handler", "access", "limits", "dialog", "capabilities", "presses"], at);
  const handler = expectMap2(map2.handler, `${at}.handler`);
  rejectUnknownKeys(handler, ["type", "dir", "run", "args", "env"], `${at}.handler`);
  if (handler.type !== "code" || typeof handler.dir !== "string" || !path.isAbsolute(handler.dir)) {
    throw new ConfigError(`${at}.handler must be {type: code} with an absolute dir`);
  }
  const run2 = checkHandlerFiles(handler.dir, handler.run, `${at}.handler`);
  const args = checkHandlerArgs(handler.args ?? [], `${at}.handler`);
  const env = checkHandlerEnv(handler.env, `${at}.handler`);
  const access2 = checkCodeAccess(map2.access, `${at}.access`);
  const limits = expectMap2(map2.limits, `${at}.limits`);
  const rate = limits.rate;
  const positive = /* @__PURE__ */ __name((n, max) => typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= max, "positive");
  if (rate === void 0 || typeof rate !== "object" || !positive(rate.count, 1e6) || !positive(rate.windowMs, 36e5) || !positive(limits.timeoutMs, 6e5)) {
    throw new ConfigError(`${at}.limits are not valid`);
  }
  const dialog = checkDialogMode(map2.dialog, `${at}.dialog`);
  const capabilities = map2.capabilities === void 0 ? void 0 : checkCapabilities(map2.capabilities, `${at}.capabilities`);
  const presses = map2.presses === void 0 ? void 0 : checkPresses(map2.presses, access2, `${at}.presses`);
  return {
    handler: { type: "code", dir: handler.dir, run: run2, args, ...env !== void 0 && { env } },
    access: access2,
    limits: {
      rate: { count: rate.count, windowMs: rate.windowMs },
      timeoutMs: limits.timeoutMs
    },
    ...dialog !== void 0 && { dialog },
    ...capabilities !== void 0 && { capabilities },
    ...presses !== void 0 && { presses }
  };
}
__name(checkCodeSpec, "checkCodeSpec");
var PHOTO_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
var MAX_PHOTO_BYTES = 10 * 1024 * 1024;
function checkPhoto(value2, where, baseDir) {
  if (typeof value2 !== "string" || value2.trim() === "") {
    throw new ConfigError(`${where} must be the path of an image file`);
  }
  const expanded = expandHome(value2.trim());
  let file;
  if (path.isAbsolute(expanded)) {
    file = expanded;
  } else if (baseDir !== void 0) {
    file = path.resolve(baseDir, expanded);
  } else {
    throw new ConfigError(`${where} must be an absolute path (or start with ~/)`);
  }
  if (!PHOTO_EXTENSIONS.includes(path.extname(file).toLowerCase())) {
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
__name(checkPhoto, "checkPhoto");
function parseDelegate(value2, where, baseDir) {
  const map2 = expectMap2(value2, where);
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
__name(parseDelegate, "parseDelegate");
function parseTriageHistory(value2, where) {
  const map2 = expectMap2(value2, where);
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
__name(parseTriageHistory, "parseTriageHistory");
function parseTriageHandoff(value2, where) {
  const map2 = expectMap2(value2, where);
  const handoffs = [];
  const text4 = /* @__PURE__ */ __name((given, at, what) => {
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
      handoffs.push({ role, description: text4(entry, at, takes) });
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
    const description = text4(long.takes, `${at}.takes`, takes);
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
    const answer = given.answer === void 0 ? void 0 : text4(given.answer, `${unavailableAt}.answer`, "what the person is told");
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
__name(parseTriageHandoff, "parseTriageHandoff");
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
__name(checkTriageHandoff, "checkTriageHandoff");
function expectMap2(value2, where) {
  if (value2 === null || typeof value2 !== "object" || Array.isArray(value2)) {
    throw new ConfigError(`${where} must be a mapping`);
  }
  return value2;
}
__name(expectMap2, "expectMap");
var OS_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
var MAX_SHARED_SOCKET = 100;
function parseSocketPath(value2, where) {
  if (typeof value2 !== "string" || value2.trim() === "") {
    throw new ConfigError(`${where}: socket must be the socket's path`);
  }
  const socket = normaliseDir(value2.trim(), `${where}.socket`);
  if (Buffer.byteLength(socket) > MAX_SHARED_SOCKET) {
    throw new ConfigError(`${where}: the socket path is longer than ${MAX_SHARED_SOCKET} bytes`);
  }
  return socket;
}
__name(parseSocketPath, "parseSocketPath");
function parseShare(value2, where) {
  const map2 = expectMap2(value2, where);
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
__name(parseShare, "parseShare");
function parseRemote(value2, where) {
  const map2 = expectMap2(value2, where);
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
__name(parseRemote, "parseRemote");
function parseSshRemote(destination, command, where) {
  if (typeof destination !== "string" || !SSH_DESTINATION.test(destination.trim())) {
    throw new ConfigError(`${where}.ssh: give ssh's destination, [user@]host`);
  }
  if (command !== void 0 && (typeof command !== "string" || command.trim() === "" || /[\n\r\0]/.test(command))) {
    throw new ConfigError(`${where}.command: give how to run teleclaude there, on one line`);
  }
  return {
    destination: destination.trim(),
    command: typeof command === "string" ? command.trim() : DEFAULT_RELAY_COMMAND
  };
}
__name(parseSshRemote, "parseSshRemote");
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
__name(remoteBot, "remoteBot");
var DEFAULT_FACTS = {
  everyMs: 5 * 60 * 1e3,
  dirSizeEveryMs: 30 * 60 * 1e3,
  dirSizeBudgetMs: 60 * 1e3,
  budgetEveryMs: 15 * 60 * 1e3
};
function parseFacts(value2, where) {
  if (value2 === void 0 || value2 === null) {
    return void 0;
  }
  if (typeof value2 !== "object" || Array.isArray(value2)) {
    throw new ConfigError(
      `${where} must be a map: every, dir-size-every, dir-size-budget, budget-every`
    );
  }
  const map2 = value2;
  rejectUnknownKeys(map2, ["every", "dir-size-every", "dir-size-budget", "budget-every"], where);
  const duration = /* @__PURE__ */ __name((key, fallback) => map2[key] === void 0 ? fallback : parseShortDuration(map2[key], `${where}.${key}`), "duration");
  return {
    everyMs: duration("every", DEFAULT_FACTS.everyMs),
    dirSizeEveryMs: duration("dir-size-every", DEFAULT_FACTS.dirSizeEveryMs),
    dirSizeBudgetMs: duration("dir-size-budget", DEFAULT_FACTS.dirSizeBudgetMs),
    budgetEveryMs: duration("budget-every", DEFAULT_FACTS.budgetEveryMs)
  };
}
__name(parseFacts, "parseFacts");
function parseSwitchboard(value2, base, where) {
  const map2 = expectMap2(value2, where);
  rejectUnknownKeys(map2, ["scope"], where);
  if (map2.scope === void 0) {
    return base;
  }
  if (typeof map2.scope !== "boolean") {
    throw new ConfigError(`${where}: scope must be true or false`);
  }
  return map2.scope;
}
__name(parseSwitchboard, "parseSwitchboard");
var EXTENSION_SECTION_NAME = /^[a-z][a-z0-9-]{0,31}$/;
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
__name(githubAccessOf, "githubAccessOf");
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
__name(warnOlderUserAuth, "warnOlderUserAuth");
function withGithubSection(extensions, watch, webhooks, github, where) {
  const section = extensions?.find((entry) => entry.name === "github");
  if (section === void 0 && watch?.github === void 0 && webhooks?.github === void 0 && github.value === void 0) {
    return extensions;
  }
  const value2 = {
    ...watch?.github !== void 0 && { watch: watch.github },
    ...webhooks?.github !== void 0 && { webhook: webhooks.github },
    ...github.value !== void 0 && { access: github.value, accessAt: github.at }
  };
  return [
    ...(extensions ?? []).filter((entry) => entry !== section),
    { name: "github", value: value2, where: section?.where ?? `${where}.extensions.github` }
  ];
}
__name(withGithubSection, "withGithubSection");
function parseExtensionPaths(value2, where) {
  const map2 = expectMap2(value2, where);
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
__name(parseExtensionPaths, "parseExtensionPaths");
function parseExtensionSections(value2, where, base) {
  const map2 = expectMap2(value2, where);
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
__name(parseExtensionSections, "parseExtensionSections");
function dropStorageBytes(map2, where) {
  if (Object.hasOwn(map2, "storage-bytes")) {
    delete map2["storage-bytes"];
    noteWarning(
      `${where}.storage-bytes is no longer used (programs keep their own data: docs/apps.md#your-apps-data); remove it`
    );
  }
}
__name(dropStorageBytes, "dropStorageBytes");
function rejectUnknownKeys(map2, known2, where) {
  checkUnknownKeys(map2, known2, where, (message) => new ConfigError(message));
}
__name(rejectUnknownKeys, "rejectUnknownKeys");
var SHORT_UNITS = { s: 1e3, m: 60 * 1e3, h: 60 * 60 * 1e3 };
function parseShortDuration(value2, where) {
  const match = typeof value2 === "string" ? /^\s*(\d+)\s*([smh])\s*$/i.exec(value2) : null;
  const amount = Number(match?.[1]);
  const unit = SHORT_UNITS[match?.[2]?.toLowerCase() ?? ""];
  if (unit === void 0 || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new ConfigError(`${where} must be a duration such as 90s, 2m (minutes) or 1h`);
  }
  return amount * unit;
}
__name(parseShortDuration, "parseShortDuration");
var TAG_KEYS = [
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
var TAG_FILE_KEYS = ["instructions-file", "triage", "delegate", "stranger", "actions"];
var OLD_TAG_TARGETS = {
  session: "agent",
  agent: "delegate",
  triage: "triage"
};
function parseTags(value2, where, options = {}) {
  if (value2 === void 0 || value2 === null) {
    return [];
  }
  const map2 = expectMap2(value2, where);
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
__name(parseTags, "parseTags");
function parseTagWatch(tag, value2, where, options = {}) {
  const map2 = expectMap2(value2, where);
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
  const watch = { tag, from: "all" };
  if (map2.route !== void 0 || map2.session !== void 0 || map2.role !== void 0) {
    const spec = looseRouteSpecOf(map2, where, {
      allowed: TAG_ROUTES,
      default: "agent",
      refused: {
        deterministic: "a tag has no fixed answer; leave route out to only keep tagged messages"
      },
      readInstructions
    });
    watch.route = spec.route;
    const definition = looseRouteDefinition(spec);
    if (definition?.instructions !== void 0) {
      watch.instructions = definition.instructions;
    }
    if (definition?.model !== void 0) {
      watch.model = definition.model;
    }
    Object.assign(watch, routeNames(spec));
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
    watch.from = map2.from;
  }
  if (map2.chats !== void 0) {
    if (!Array.isArray(map2.chats) || map2.chats.length === 0 || !map2.chats.every((chat) => typeof chat === "number" && Number.isSafeInteger(chat))) {
      throw new ConfigError(`${where}.chats must be a non-empty list of numeric chat ids`);
    }
    watch.chats = [...new Set(map2.chats)];
  }
  if (map2.retention !== void 0) {
    watch.retention = map2.retention === "forever" ? "forever" : parseDuration(map2.retention, `${where}.retention`);
  }
  if (map2.priority !== void 0) {
    if (typeof map2.priority !== "number" || !Number.isSafeInteger(map2.priority)) {
      throw new ConfigError(`${where}.priority must be a whole number`);
    }
    watch.priority = map2.priority;
  }
  if (map2.stranger !== void 0) {
    watch.stranger = parseTagStranger(map2.stranger, `${where}.stranger`, readInstructions);
  }
  if (map2.actions !== void 0) {
    if (watch.chats === void 0) {
      throw new ConfigError(
        `${where}.actions needs chats: a topic id belongs to a group, so list the group`
      );
    }
    watch.actions = parseTagActions(map2.actions, `${where}.actions`);
  }
  return watch;
}
__name(parseTagWatch, "parseTagWatch");
function routeKeysOf(map2) {
  const spec = {};
  for (const key of ROUTE_SPEC_KEYS) {
    if (map2[key] !== void 0) {
      spec[key] = map2[key];
    }
  }
  return spec;
}
__name(routeKeysOf, "routeKeysOf");
function asConfigError(parse4) {
  try {
    return parse4();
  } catch (error) {
    if (error instanceof RouteError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
}
__name(asConfigError, "asConfigError");
function looseRouteSpecOf(map2, where, options) {
  return asConfigError(() => parseLooseRouteSpec(routeKeysOf(map2), where, options));
}
__name(looseRouteSpecOf, "looseRouteSpecOf");
function parseTagStranger(value2, where, readInstructions) {
  if (value2 === "off") {
    return {};
  }
  const map2 = expectMap2(value2, where);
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
__name(parseTagStranger, "parseTagStranger");
function parseTagActions(value2, where) {
  const map2 = expectMap2(value2, where);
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
__name(parseTagActions, "parseTagActions");
function parseAlerts(value2, where) {
  if (value2 === void 0 || value2 === true) {
    return DEFAULT_ALERTS;
  }
  if (value2 === false) {
    return {
      ...DEFAULT_ALERTS,
      kinds: { polling: false, "telegram-errors": false, transcription: false, store: false }
    };
  }
  const map2 = expectMap2(value2, where);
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
__name(parseAlerts, "parseAlerts");
function parseSecretary(value2, where) {
  const map2 = expectMap2(value2, where);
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
      for (const [key, value3] of Object.entries(switches)) {
        if (typeof value3 !== "boolean") {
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
    for (const [key, value3] of Object.entries(switches)) {
      if (typeof value3 !== "boolean") {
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
__name(parseSecretary, "parseSecretary");
function parsePeerLimits(value2, where) {
  if (value2 === void 0 || value2 === null) {
    return DEFAULT_PEER_LIMITS;
  }
  const map2 = expectMap2(value2, where);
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
__name(parsePeerLimits, "parsePeerLimits");
var DMS_LEVEL_KEYS = [...ROUTE_SPEC_KEYS, "response", "photo"];
function parseDms(value2, where, baseDir) {
  const map2 = expectMap2(value2, where);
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
__name(parseDms, "parseDms");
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
__name(parseDmsLevel, "parseDmsLevel");
function parseStrangers(value2, where) {
  if (value2 === void 0 || value2 === null) {
    return DEFAULT_STRANGERS;
  }
  const map2 = expectMap2(value2, where);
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
__name(parseStrangers, "parseStrangers");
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
__name(parseStrangerRules, "parseStrangerRules");
var BOOST_RULE_KEYS = ["thanks", "notify-owner"];
var BOOST_THANKS_KEYS = ["text", "format", "visibility", "topic", ...ROUTE_SPEC_KEYS];
function parseBoosts(value2, where) {
  const map2 = expectMap2(value2, where);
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
__name(parseBoosts, "parseBoosts");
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
__name(parseBoostRules, "parseBoostRules");
function parseBoostThanks(value2, where) {
  const map2 = typeof value2 === "string" ? { text: value2 } : expectMap2(value2, where);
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
__name(parseBoostThanks, "parseBoostThanks");
var WELCOME_RULE_KEYS = ["topic", "visibility", "retention", "max-per-minute"];
var WELCOME_ANSWER_KEYS = [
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
function parseWelcome(value2, where, baseDir) {
  const map2 = expectMap2(value2, where);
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
__name(parseWelcome, "parseWelcome");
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
__name(parseWelcomeRules, "parseWelcomeRules");
function parseWelcomeVisibility(value2, where) {
  if (value2 === void 0) {
    return void 0;
  }
  if (value2 !== "public" && value2 !== "ephemeral") {
    throw new ConfigError(`${where} must be public or ephemeral`);
  }
  return value2;
}
__name(parseWelcomeVisibility, "parseWelcomeVisibility");
function parseWelcomeRetention(value2, where) {
  if (value2 === "forever") {
    return void 0;
  }
  let ms;
  try {
    ms = parseShortDuration(value2, where);
  } catch {
    try {
      ms = parseDuration(value2, where);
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
__name(parseWelcomeRetention, "parseWelcomeRetention");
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
__name(parseWelcomePhotos, "parseWelcomePhotos");
function parseWelcomeRoute(map2, where, baseDir) {
  try {
    return parseRouteSpec(map2, where, {
      allowed: WELCOME_ROUTES,
      default: "deterministic",
      readInstructions: /* @__PURE__ */ __name((value2, at) => readInstructionsFile(value2, at, baseDir), "readInstructions")
    });
  } catch (error) {
    if (error instanceof RouteError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
}
__name(parseWelcomeRoute, "parseWelcomeRoute");
function readInstructionsFile(value2, where, baseDir) {
  const file = resolvePath(value2, where, baseDir);
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    throw new ConfigError(`${where}: cannot read ${file}: ${error.message}`);
  }
}
__name(readInstructionsFile, "readInstructionsFile");
function parseWelcomeSources(value2, level, where, baseDir) {
  const map2 = expectMap2(value2, where);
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
__name(parseWelcomeSources, "parseWelcomeSources");
function parseWelcomeAnswer(value2, where, baseDir) {
  const map2 = expectMap2(value2, where);
  rejectUnknownKeys(map2, WELCOME_ANSWER_KEYS, where);
  const sources = map2.sources === void 0 ? void 0 : parseWelcomeSources(map2.sources, map2, `${where}.sources`, baseDir);
  const spec = parseWelcomeRoute(map2, where, baseDir);
  let text4;
  if (map2.text !== void 0) {
    if (typeof map2.text !== "string" || map2.text.trim() === "") {
      throw new ConfigError(`${where}.text must be a non-empty text`);
    }
    const unknown = unknownPlaceholders(map2.text);
    if (unknown.length > 0) {
      const known2 = WELCOME_PLACEHOLDERS.map((p) => `{${p}}`).join(", ");
      throw new ConfigError(`${where}.text: unknown placeholder {${unknown[0]}}; known: ${known2}`);
    }
    text4 = map2.text.trim();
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
  if (spec.route === "deterministic" && text4 === void 0 && photos.length === 0) {
    throw new ConfigError(`${where}: a deterministic welcome needs text or a photo`);
  }
  const visibility = parseWelcomeVisibility(map2.visibility, `${where}.visibility`);
  return {
    ...spec,
    ...text4 !== void 0 && { text: text4 },
    ...format !== void 0 && { format },
    photos,
    photoMode: mode,
    ...visibility !== void 0 && { visibility },
    ...sources !== void 0 && sources.size > 0 && { sources }
  };
}
__name(parseWelcomeAnswer, "parseWelcomeAnswer");
var GUARD_RULE_KEYS = ["notify-owner", "notify-sound", "max-per-minute"];
var GUARD_ANSWER_KEYS = ["decision", "sources", ...ROUTE_SPEC_KEYS];
function parseGuard(value2, where, baseDir) {
  const map2 = expectMap2(value2, where);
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
__name(parseGuard, "parseGuard");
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
__name(parseGuardRules, "parseGuardRules");
function parseGuardDecision(value2, where) {
  if (typeof value2 !== "string" || !GUARD_DECISIONS.includes(value2)) {
    throw new ConfigError(`${where} must be one of ${GUARD_DECISIONS.join(", ")}`);
  }
  return value2;
}
__name(parseGuardDecision, "parseGuardDecision");
function parseGuardAnswer(value2, where, baseDir, nested = false) {
  if (typeof value2 === "string") {
    return { route: "deterministic", decision: parseGuardDecision(value2, where) };
  }
  const map2 = expectMap2(value2, where);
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
__name(parseGuardAnswer, "parseGuardAnswer");
var WATCH_KEYS = ["github", "topics", "all"];
var GITHUB_WATCH_KEYS = ["interval", "budget", "repos"];
var REPO_WATCH_KEYS = [
  "source",
  "events",
  "chat",
  "topic",
  "text",
  "format",
  "approve-button",
  ...ROUTE_SPEC_KEYS
];
var REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
function parseWatch(value2, where, baseDir) {
  const map2 = expectMap2(value2, where);
  rejectUnknownKeys(map2, WATCH_KEYS, where);
  const topics = map2.topics === void 0 || map2.topics === null ? [] : parseTopicWatches(map2.topics, `${where}.topics`, baseDir);
  const all = map2.all === void 0 || map2.all === null ? [] : parseAllWatch(map2.all, `${where}.all`);
  return {
    ...map2.github !== void 0 && map2.github !== null && { github: parseGithubWatch(map2.github, `${where}.github`, baseDir) },
    ...topics.length > 0 && { topics },
    ...all.length > 0 && { all }
  };
}
__name(parseWatch, "parseWatch");
function parseAllWatch(value2, where) {
  const groups = [];
  for (const [chatKey, on] of Object.entries(expectMap2(value2, where))) {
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
__name(parseAllWatch, "parseAllWatch");
function parseTopicWatches(value2, where, baseDir) {
  const watches = [];
  for (const [chatKey, topics] of Object.entries(expectMap2(value2, where))) {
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
__name(parseTopicWatches, "parseTopicWatches");
var TOPIC_WATCH_KEYS = ["route", "instructions", "model", "session", "role", "from", "events"];
var TOPIC_WATCH_FILE_KEYS = ["instructions-file", "triage", "delegate", "stranger"];
function parseTopicWatch(chatId2, threadId, value2, where, options = {}) {
  const map2 = expectMap2(value2, where);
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
  const watch = {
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
    watch.from = map2.from;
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
    watch.events = events;
  }
  if (map2.stranger !== void 0) {
    watch.stranger = parseTagStranger(map2.stranger, `${where}.stranger`, readInstructions);
  }
  return watch;
}
__name(parseTopicWatch, "parseTopicWatch");
function parseGithubWatch(value2, where, baseDir) {
  const map2 = expectMap2(value2, where);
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
    if (repos2.some((watch) => watch.repo === repo)) {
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
__name(parseGithubWatch, "parseGithubWatch");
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
    for (const [event, value2] of Object.entries(map2.events)) {
      const at = `${where}.events.${event}`;
      const own = value2 === null ? {} : expectMap2(value2, at);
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
  const text4 = map2.text ?? DEFAULT_WATCH_TEXT;
  if (typeof text4 !== "string" || text4.trim() === "") {
    throw new ConfigError(`${where}.text must be a non-empty text`);
  }
  const unknown = unknownPlaceholders(text4, WATCH_PLACEHOLDERS);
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
    const refused2 = checkAppId(button.app);
    if (refused2 !== void 0) {
      throw new ConfigError(`${at}.app: ${refused2}`);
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
    text: text4.trim(),
    ...format !== void 0 && { format },
    ...approveButton !== void 0 && { approveButton },
    ...byEvent !== void 0 && { byEvent }
  };
}
__name(parseRepoWatch, "parseRepoWatch");
var EVENT_ROUTE_KEYS = REPO_WATCH_KEYS.filter((key) => key !== "source" && key !== "events");
var ROUTE_DEFINITION_KEYS = [
  "route",
  "delegate",
  "triage",
  "instructions",
  "instructions-file",
  "model"
];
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
__name(eventRouteBase, "eventRouteBase");
var WEBHOOKS_KEYS = ["listen", "base-path", "public", "public-url", "github"];
var GITHUB_WEBHOOK_KEYS = ["secret", "secret-file"];
function parsePublicUrl(value2, where) {
  if (typeof value2 !== "string" || !/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._~-]+)*$/.test(value2.trim())) {
    throw new ConfigError(
      `${where} must be the https URL the tunnel serves the base path as, such as https://example.com/tlc (no trailing slash)`
    );
  }
  return value2.trim();
}
__name(parsePublicUrl, "parsePublicUrl");
function parseWebhooks(value2, where) {
  const map2 = expectMap2(value2, where);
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
__name(parseWebhooks, "parseWebhooks");
var DEFAULT_TELEGRAM_BUDGET = { perMinute: 20, burst: 5 };
function parseTelegramBudget(value2, where) {
  if (value2 === false || value2 === "off") {
    return false;
  }
  const map2 = expectMap2(value2, where);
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
__name(parseTelegramBudget, "parseTelegramBudget");
function parseTelegramSettings(value2, where) {
  const map2 = expectMap2(value2, where);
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
__name(parseTelegramSettings, "parseTelegramSettings");
function parseApiRoot(value2, where) {
  const text4 = typeof value2 === "string" ? value2.trim() : void 0;
  const match = text4 === void 0 ? null : /^(https?):\/\/([A-Za-z0-9.-]+|\[::1\])(:\d{1,5})?((?:\/[A-Za-z0-9._~-]+)*)$/.exec(text4);
  const segments = match?.[4]?.split("/").slice(1) ?? [];
  const port = match?.[3] === void 0 ? void 0 : Number(match[3].slice(1));
  if (text4 === void 0 || match === null || segments.some((segment) => segment === "." || segment === "..") || port !== void 0 && (port < 1 || port > 65535)) {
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
  return text4;
}
__name(parseApiRoot, "parseApiRoot");
function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.includes(host) || host === "[::1]" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}
__name(isLoopbackHost, "isLoopbackHost");
var APPS_KEYS = [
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
var TELEGRAM_LOGIN_KEYS = ["client-secret-file"];
var RELAY_KEYS = [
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
function parseRelayLimits(value2, where) {
  const limits = { ...DEFAULT_RELAY_LIMITS };
  if (value2 === void 0 || value2 === null) {
    return limits;
  }
  const map2 = expectMap2(value2, where);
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
__name(parseRelayLimits, "parseRelayLimits");
var LINKS_KEYS = ["upload-max-size", "keep-uploads", "secret-folders"];
function parseLinksConfig(value2, where) {
  if (value2 === void 0 || value2 === null) {
    return {};
  }
  const map2 = expectMap2(value2, where);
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
__name(parseLinksConfig, "parseLinksConfig");
var PERMANENT_APP_KEYS = ["mount", "dir", "title", "access", "manifest", "files"];
var PERMANENT_OWN_FIELDS = ["id", "title", "access"];
function parsePermanentManifest(value2, at) {
  const patch = expectMap2(value2, at);
  for (const key of Object.keys(patch)) {
    if (PERMANENT_OWN_FIELDS.includes(key)) {
      throw new ConfigError(`${at}.${key}: set it on the permanent app itself, not in manifest:`);
    }
  }
  return patch;
}
__name(parsePermanentManifest, "parsePermanentManifest");
function parsePermanentFiles(value2, at) {
  const map2 = expectMap2(value2, at);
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
__name(parsePermanentFiles, "parsePermanentFiles");
function parseApps3(value2, where, baseDir) {
  const map2 = expectMap2(value2, where);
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
      const access2 = parseAccess(entry.access);
      if (typeof access2 === "object" && "error" in access2) {
        throw new ConfigError(`${at}: ${access2.error}`);
      }
      const manifest = entry.manifest === void 0 || entry.manifest === null ? void 0 : parsePermanentManifest(entry.manifest, `${at}.manifest`);
      const files = entry.files === void 0 || entry.files === null ? void 0 : parsePermanentFiles(entry.files, `${at}.files`);
      permanent.push({
        id,
        mount,
        dir: resolvePath(entry.dir, `${at}.dir`, baseDir),
        ...typeof title === "string" && { title: title.trim() },
        access: access2,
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
__name(parseApps3, "parseApps");
function parseTelegramLogin(value2, where, baseDir) {
  const map2 = expectMap2(value2, where);
  rejectUnknownKeys(map2, TELEGRAM_LOGIN_KEYS, where);
  return {
    clientSecretFile: resolvePath(
      map2["client-secret-file"],
      `${where}.client-secret-file`,
      baseDir
    )
  };
}
__name(parseTelegramLogin, "parseTelegramLogin");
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
__name(checkWebhookListeners, "checkWebhookListeners");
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
__name(checkGithubBudget, "checkGithubBudget");
function parseStatusMessage(value2, where) {
  if (value2 === void 0 || value2 === null || value2 === true) {
    return DEFAULT_STATUS_MESSAGE;
  }
  if (value2 === false) {
    return { ...DEFAULT_STATUS_MESSAGE, enabled: false };
  }
  if (typeof value2 !== "object" || Array.isArray(value2)) {
    throw new ConfigError(`${where} must be true, false, or a map with pin and disconnected-after`);
  }
  const map2 = expectMap2(value2, where);
  rejectUnknownKeys(map2, ["enabled", "pin", "disconnected-after"], where);
  const after = map2["disconnected-after"];
  return {
    enabled: optionalBoolean(map2.enabled, `${where}.enabled`) ?? true,
    pin: optionalBoolean(map2.pin, `${where}.pin`) ?? DEFAULT_STATUS_MESSAGE.pin,
    disconnectedAfterMs: after === void 0 ? DEFAULT_STATUS_MESSAGE.disconnectedAfterMs : after === 0 || after === "0" || after === false || after === "off" ? 0 : parseShortDuration(after, `${where}.disconnected-after`)
  };
}
__name(parseStatusMessage, "parseStatusMessage");
function parseDeliverEdits(value2, where) {
  if (value2 === void 0 || value2 === null || value2 === false) {
    return void 0;
  }
  if (value2 === true) {
    return DEFAULT_DELIVER_EDITS;
  }
  if (typeof value2 !== "object" || Array.isArray(value2)) {
    throw new ConfigError(`${where} must be true, false, or a map with debounce and model`);
  }
  const map2 = expectMap2(value2, where);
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
__name(parseDeliverEdits, "parseDeliverEdits");
function parseStaleAfter(value2, where) {
  if (value2 === 0 || value2 === "0" || value2 === false || value2 === "off") {
    return 0;
  }
  return parseShortDuration(value2, where);
}
__name(parseStaleAfter, "parseStaleAfter");
var MANAGED_KEYS = ["venv", "model", "device", "gpu-libraries", "language"];
var BEHAVIOUR_KEYS = ["auto", "video-notes", "max-duration", "timeout"];
function parseTranscribe(value2, where, baseDir) {
  const map2 = value2 === null ? {} : expectMap2(value2, where);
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
    const command = map2.command;
    if (!Array.isArray(command) || command.length === 0 || !command.every((arg) => typeof arg === "string" && arg !== "")) {
      throw new ConfigError(`${where}.command must be a list: the program, then its arguments`);
    }
    if (!command.some((arg) => arg.includes("{input}"))) {
      throw new ConfigError(`${where}.command must pass the audio file as {input}`);
    }
    const [program, ...args] = command;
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
__name(parseTranscribe, "parseTranscribe");
function optionalBoolean(value2, where) {
  if (value2 !== void 0 && typeof value2 !== "boolean") {
    throw new ConfigError(`${where} must be true or false`);
  }
  return value2;
}
__name(optionalBoolean, "optionalBoolean");
function expandHome(file) {
  return file === "~" || file.startsWith("~/") ? path.join(homedir(), file.slice(1)) : file;
}
__name(expandHome, "expandHome");
function expectBot(value2, bots, invalidBots, where) {
  if (typeof value2 !== "string" || !(bots.has(value2) || invalidBots.has(value2))) {
    throw new ConfigError(`${where} must name a bot configured under telegram`);
  }
}
__name(expectBot, "expectBot");
function resolvePath(value2, where, baseDir) {
  if (typeof value2 !== "string" || value2.trim() === "") {
    throw new ConfigError(`${where} must be a path`);
  }
  const expanded = expandHome(value2.trim());
  if (path.isAbsolute(expanded)) {
    return path.resolve(expanded);
  }
  if (baseDir === void 0) {
    throw new ConfigError(`${where}: paths must be absolute or start with ~/`);
  }
  return path.resolve(baseDir, expanded);
}
__name(resolvePath, "resolvePath");
function botSettingsFile(entry, where, source) {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
    return void 0;
  }
  const settings = entry.settings;
  if (settings === void 0 || settings === null) {
    return void 0;
  }
  return resolvePath(
    settings,
    `${where}.settings`,
    path.isAbsolute(source) ? path.dirname(source) : void 0
  );
}
__name(botSettingsFile, "botSettingsFile");
var RENAMED_KEYS = {
  sidecar: "switchboard",
  wrapper: "runner"
};
function refuseRenamedKeys(map2, keys, where) {
  for (const key of keys) {
    if (Object.hasOwn(map2, key)) {
      throw new ConfigError(
        `${where}: ${key}: is now ${RENAMED_KEYS[key]}:; run \`teleclaude migrate\` to rewrite the config files`
      );
    }
  }
}
__name(refuseRenamedKeys, "refuseRenamedKeys");
var RUNNER_PROGRESS = ["none", "line", "throttled", "summary", "each"];
var RELEASE_MODES = ["manual", "ask", "auto"];
var DEFAULT_RUNNER_STALL = {
  model: 2 * 6e4,
  tool: 10 * 6e4,
  quick: 2 * 6e4,
  background: 30 * 6e4
};
function parseRoles(value2, where, baseDir) {
  const map2 = expectMap2(value2, where);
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
__name(parseRoles, "parseRoles");
function parseInstructionsSource(map2, where, baseDir) {
  const text4 = map2.instructions;
  const file = map2["instructions-file"];
  if (text4 !== void 0 && text4 !== null && file !== void 0 && file !== null) {
    throw new ConfigError(`${where}: give instructions or instructions-file, not both`);
  }
  if (file !== void 0 && file !== null) {
    const resolved = resolvePath(file, `${where}.instructions-file`, baseDir);
    readInstructionsFile(resolved, `${where}.instructions-file`, void 0);
    return { file: resolved };
  }
  if (text4 === void 0 || text4 === null) {
    return void 0;
  }
  if (typeof text4 !== "string" || text4.trim() === "") {
    throw new ConfigError(
      `${where}.instructions must be text (or use instructions-file for a path)`
    );
  }
  return { text: text4.trim() };
}
__name(parseInstructionsSource, "parseInstructionsSource");
function parseInstructionsFrom(value2, where) {
  if (value2 === void 0 || value2 === null) {
    return void 0;
  }
  if (!Array.isArray(value2)) {
    throw new ConfigError(
      `${where} must be a list of { role, people, triggered-by } entries (whose messages its holders take as instructions)`
    );
  }
  return value2.map((item, index) => {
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
__name(parseInstructionsFrom, "parseInstructionsFrom");
function parseRoleTools(value2, where) {
  const map2 = expectMap2(value2, where);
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
__name(parseRoleTools, "parseRoleTools");
var ROLE_GITHUB_APP = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
var TOOL_RULE = /^[A-Za-z0-9_.*-]+(\(.+\))?$/;
function parseRolePick(value2, where, baseDir) {
  const map2 = expectMap2(value2, where);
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
    const code2 = parseCodeCommand({ handler, limits }, where, baseDir);
    const timeout = limits !== void 0 && expectMap2(limits, `${where}.limits`).timeout !== void 0;
    return {
      route: "deterministic",
      handler: {
        ...code2,
        access: "owner",
        limits: { ...code2.limits, ...timeout ? {} : { timeoutMs: PICK_DEADLINE_MS } }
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
__name(parseRolePick, "parseRolePick");
function parseRunnerStall(value2, where) {
  if (value2 === false) {
    return false;
  }
  if (value2 === true || value2 === void 0 || value2 === null) {
    return { ...DEFAULT_RUNNER_STALL };
  }
  const map2 = expectMap2(value2, where);
  const keys = ["model", "tool", "quick", "background"];
  rejectUnknownKeys(map2, [...keys], where);
  const out = { ...DEFAULT_RUNNER_STALL };
  for (const key of keys) {
    if (map2[key] !== void 0) {
      out[key] = parseShortDuration(map2[key], `${where}.${key}`);
    }
  }
  return out;
}
__name(parseRunnerStall, "parseRunnerStall");
function parseRunner(value2, where) {
  const map2 = expectMap2(value2, where);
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
__name(parseRunner, "parseRunner");
var SECRET_BOT_KEYS = ["api-key", "webhooks", "github"];
function readSettingsFile(file) {
  return readFileSync(file, "utf8");
}
__name(readSettingsFile, "readSettingsFile");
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
    path.isAbsolute(source) ? path.dirname(source) : void 0
  );
  let text4;
  try {
    text4 = read(file);
  } catch (error) {
    throw new ConfigError(`${at}: cannot read ${file}: ${error.message}`);
  }
  let raw;
  try {
    raw = (0, import_yaml4.parse)(text4);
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
      dir: path.dirname(file)
    };
  }
  return {
    bot: { ...own, ...values },
    keys: new Set(Object.keys(values)),
    dir: path.dirname(file)
  };
}
__name(withSettings, "withSettings");
function normaliseDir(dir, where) {
  const expanded = dir === "~" || dir.startsWith("~/") ? path.join(homedir(), dir.slice(1)) : dir;
  if (!path.isAbsolute(expanded)) {
    throw new ConfigError(`${where}: paths must be absolute or start with ~/`);
  }
  return path.resolve(expanded);
}
__name(normaliseDir, "normaliseDir");
function configuredRoles(bot) {
  const names = [];
  const seen = /* @__PURE__ */ new Set();
  const visit = /* @__PURE__ */ __name((value2) => {
    if (value2 === null || typeof value2 !== "object" || seen.has(value2)) {
      return;
    }
    seen.add(value2);
    if (value2 instanceof Secret) {
      return;
    }
    if (value2 instanceof Map || Array.isArray(value2)) {
      for (const entry of value2.values()) {
        visit(entry);
      }
      return;
    }
    const record = value2;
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
__name(configuredRoles, "configuredRoles");
function checkRouteRoles(bot, where) {
  const defined = bot.roles?.defined ?? DEFAULT_ROLES.defined;
  const missing = configuredRoles(bot).filter((role) => !defined.has(role));
  if (missing.length > 0) {
    throw new ConfigError(
      `${where}: routes name ${missing.length === 1 ? "role" : "roles"} ${missing.join(", ")}, which roles: does not define`
    );
  }
}
__name(checkRouteRoles, "checkRouteRoles");

// extensions/github/webhook.ts
var REMEMBERED_DELIVERIES = 1e3;
var GithubWebhook = class {
  static {
    __name(this, "GithubWebhook");
  }
  #deps;
  #now;
  #seen = /* @__PURE__ */ new Set();
  #refused = 0;
  #lastDeliveryAt;
  /** Issue and pull request deliveries handed to the watch. */
  #accepted = 0;
  /** Verified deliveries of other event types, by `X-GitHub-Event`. */
  #ignored = /* @__PURE__ */ new Map();
  #warnedNoSecret = false;
  #secret;
  /** Why the configured secret can't be used, for status. */
  #secretError;
  /** The Apps' own webhook secrets, by App name. */
  #appSecrets = /* @__PURE__ */ new Map();
  /** Apps whose configured secret file can't be used, for status. */
  #appSecretErrors = [];
  constructor(deps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }
  /**
   * The secret: inline, or read from `secret-file`, which must be a file only
   * its owner can read. Its contents never reach a log or status.
   */
  async loadSecret() {
    await this.#loadAppSecrets();
    const github = this.#deps.config;
    if (github === void 0) {
      return;
    }
    if (github.secret !== void 0) {
      this.#secret = github.secret;
      return;
    }
    const file = github.secretFile;
    try {
      this.#secret = await readSecretFile(file);
    } catch (error) {
      const reason = refusalReason(error);
      this.#secretError = `secret-file ${file} refused: ${reason}`;
      this.#deps.log.warn(
        "webhook.secret_refused",
        "the webhook secret file can't be used: GitHub deliveries are refused",
        { file, reason }
      );
    }
  }
  /**
   * Each App's own secret: its `webhook-secret-file`, else `<key>.webhook-secret`
   * next to its key when there is one (where the creation flow writes it). An
   * App without one takes deliveries on the shared path only.
   */
  async #loadAppSecrets() {
    for (const app of this.#deps.apps ?? []) {
      const named = app.webhookSecretFile;
      const file = named ?? (app.keyFile === void 0 ? void 0 : besideKey(app.keyFile));
      if (file === void 0) {
        continue;
      }
      try {
        this.#appSecrets.set(app.name, await readSecretFile(file));
      } catch (error) {
        if (named === void 0 && error.code === "ENOENT") {
          continue;
        }
        const reason = refusalReason(error);
        this.#appSecretErrors.push(`${app.name}'s webhook secret ${file} refused: ${reason}`);
        this.#deps.log.warn(
          "webhook.app_secret_refused",
          "a GitHub App's webhook secret file can't be used: deliveries on its own path are refused",
          { app: app.name, file, reason }
        );
      }
    }
  }
  /** Takes a reloaded `webhooks.github` and Apps, and reads their secrets again. */
  async update(config, apps = this.#deps.apps) {
    const { config: _old, apps: _oldApps, ...rest } = this.#deps;
    this.#deps = { ...rest, config, ...apps !== void 0 && { apps } };
    this.#secret = void 0;
    this.#secretError = void 0;
    this.#appSecrets = /* @__PURE__ */ new Map();
    this.#appSecretErrors = [];
    this.#warnedNoSecret = false;
    await this.loadSecret();
  }
  /** The endpoint on the bot's listener: the shared path, and each App's under it. */
  endpoint() {
    return {
      path: GITHUB_WEBHOOK_PATH,
      under: true,
      methods: ["POST"],
      handle: /* @__PURE__ */ __name(async (request) => this.#handle(request), "handle")
    };
  }
  /** One part of the webhooks status line. */
  describe() {
    const parts = [];
    const apps = this.#appSecrets.size;
    const refused2 = apps > 0 ? "deliveries on the shared path refused" : "deliveries refused";
    if (this.#secretError !== void 0) {
      parts.push(`${this.#secretError}, ${refused2}`);
    } else if (this.#secret === void 0 && apps === 0) {
      parts.push("no GitHub secret, deliveries refused");
    } else if (this.#lastDeliveryAt !== void 0) {
      const minutes = Math.max(0, Math.round((this.#now() - this.#lastDeliveryAt) / 6e4));
      parts.push(`last GitHub delivery ${minutes} min ago`);
    } else {
      parts.push("no GitHub delivery yet");
    }
    if (this.#secret === void 0 && this.#secretError === void 0 && apps > 0) {
      parts.push(`no bot-wide secret, ${refused2}`);
    }
    if (apps > 0) {
      parts.push(`${apps} ${apps === 1 ? "App" : "Apps"} with a secret for its own path`);
    }
    parts.push(...this.#appSecretErrors);
    if (this.#refused > 0) {
      parts.push(`${this.#refused} refused (bad signature)`);
    }
    if (this.#ignored.size > 0) {
      const total = [...this.#ignored.values()].reduce((sum, count) => sum + count, 0);
      const types = [...this.#ignored.keys()].slice(0, 5).join(", ");
      parts.push(`${total} ignored (${types}): watches take only Issues and Pull requests`);
      if (this.#accepted === 0) {
        parts.push("no Issues or Pull requests delivery yet: check the webhook's events on GitHub");
      }
    }
    return `GitHub webhook: ${parts.join("; ")}`;
  }
  async #handle(request) {
    const log = this.#deps.log;
    const target = this.#target(request.path);
    if (target === void 0) {
      return text3(404, "no such App");
    }
    const secret = target.secret;
    if (secret === void 0) {
      if (target.app !== void 0) {
        log.warn(
          "webhook.app_no_secret",
          "a GitHub delivery came on an App's path, but the App has no usable webhook secret: refused",
          { app: target.app.name }
        );
        return text3(403, "not configured");
      }
      if (!this.#warnedNoSecret) {
        this.#warnedNoSecret = true;
        log.warn(
          "webhook.no_secret",
          "a GitHub delivery came, but there is no usable webhook secret: refused"
        );
      }
      return text3(403, "not configured");
    }
    const type = request.headers["content-type"] ?? "";
    if (!/^application\/json\b/i.test(type)) {
      return text3(415, "application/json only");
    }
    if (!signatureMatches(secret.reveal(), request.body, request.headers["x-hub-signature-256"])) {
      this.#refused += 1;
      log.warn("webhook.bad_signature", "a GitHub delivery's signature does not match: refused", {
        refused: this.#refused,
        ...target.app !== void 0 && { app: target.app.name }
      });
      return text3(401, "bad signature");
    }
    if (target.app !== void 0) {
      const kind = request.headers["x-github-hook-installation-target-type"];
      const id = request.headers["x-github-hook-installation-target-id"];
      if (kind === "integration" && id !== void 0 && target.app.appId !== void 0 && id !== target.app.appId) {
        log.warn(
          "webhook.other_app",
          "a GitHub delivery on an App's path names another App: refused",
          { app: target.app.name }
        );
        return text3(403, "another App's delivery");
      }
    }
    const event = request.headers["x-github-event"] ?? "";
    const delivery = request.headers["x-github-delivery"];
    if (delivery !== void 0 && this.#seen.has(delivery)) {
      return text3(200, "already delivered");
    }
    if (delivery !== void 0) {
      this.#remember(delivery);
    }
    this.#lastDeliveryAt = this.#now();
    if (event === "ping") {
      log.info("webhook.ping", "GitHub pinged the webhook");
      return text3(200, "pong");
    }
    const installation = event === "installation" || event === "installation_repositories";
    if (installation && this.#deps.onInstallation !== void 0) {
      const onInstallation = this.#deps.onInstallation;
      let payload2;
      try {
        payload2 = JSON.parse(request.body.toString("utf8"));
      } catch {
        return text3(400, "unreadable JSON");
      }
      return { ...text3(202, "accepted"), after: /* @__PURE__ */ __name(async () => onInstallation(event, payload2), "after") };
    }
    if (!GITHUB_WEBHOOK_EVENTS.includes(event)) {
      this.#ignore(event);
      return { status: 204 };
    }
    let payload;
    try {
      payload = JSON.parse(request.body.toString("utf8"));
    } catch {
      return text3(400, "unreadable JSON");
    }
    this.#accepted += 1;
    return {
      ...text3(202, "accepted"),
      after: /* @__PURE__ */ __name(async () => {
        log.info("webhook.received", "a GitHub delivery came", { event });
        await this.#deps.onDelivery(event, payload);
      }, "after")
    };
  }
  /**
   * Whose delivery a path is, and the one secret that verifies it: the shared
   * path's bot-wide secret, or an App's own on its path. Undefined: a path
   * naming no App of the bot's.
   */
  #target(at) {
    if (at === GITHUB_WEBHOOK_PATH) {
      return { secret: this.#secret };
    }
    const name = at.slice(GITHUB_WEBHOOK_PATH.length + 1);
    const app = (this.#deps.apps ?? []).find((candidate) => candidate.name === name);
    return app === void 0 ? void 0 : { app, secret: this.#appSecrets.get(app.name) };
  }
  /** Counts a delivery of an event type no watch takes; logs each type once. */
  #ignore(event) {
    const name = /^[a-z_]{1,40}$/.test(event) ? event : "unknown";
    const seen = this.#ignored.get(name);
    if (seen === void 0 && this.#ignored.size >= 20) {
      this.#ignored.set("other", (this.#ignored.get("other") ?? 0) + 1);
      return;
    }
    this.#ignored.set(name, (seen ?? 0) + 1);
    if (seen === void 0) {
      this.#deps.log.info(
        "webhook.ignored",
        "a GitHub delivery of an event no watch takes: ignored (watches take Issues and Pull requests)",
        { event: name }
      );
    }
  }
  #remember(delivery) {
    this.#seen.add(delivery);
    if (this.#seen.size > REMEMBERED_DELIVERIES) {
      const oldest = this.#seen.values().next().value;
      if (oldest !== void 0) {
        this.#seen.delete(oldest);
      }
    }
  }
};
function text3(status, body) {
  return { status, body: `${body}
`, contentType: "text/plain; charset=utf-8" };
}
__name(text3, "text");
function appWebhookPath(name) {
  return `${GITHUB_WEBHOOK_PATH}/${encodeURIComponent(name)}`;
}
__name(appWebhookPath, "appWebhookPath");
function besideKey(keyFile) {
  return keyFile.endsWith(".pem") ? path2.join(path2.dirname(keyFile), `${path2.basename(keyFile, ".pem")}.webhook-secret`) : void 0;
}
__name(besideKey, "besideKey");
async function readSecretFile(file) {
  const info = await stat(file);
  if (!info.isFile()) {
    throw new Error("it is not a file");
  }
  if ((info.mode & 63) !== 0) {
    throw new Error("group or others can read it; chmod 600 it");
  }
  const value2 = (await readFile(file, "utf8")).trim();
  if (value2.length < 16) {
    throw new Error("it holds no secret of at least 16 characters");
  }
  return new Secret(value2);
}
__name(readSecretFile, "readSecretFile");
function refusalReason(error) {
  return error.code === "ENOENT" ? "it does not exist" : error.message;
}
__name(refusalReason, "refusalReason");
function signatureMatches(secret, body, header) {
  if (header === void 0 || !header.startsWith("sha256=")) {
    return false;
  }
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(header.slice("sha256=".length), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
__name(signatureMatches, "signatureMatches");

// extensions/github/app-manifest.ts
var PERMISSION_PRESETS = {
  sessions: {
    description: "sessions push, open pull requests and work on issues as the App",
    permissions: {
      contents: "write",
      pull_requests: "write",
      issues: "write",
      metadata: "read"
    }
  },
  read: {
    description: "read-only, for Mini Apps' github routes (repository, issues, pulls, commits)",
    permissions: {
      contents: "read",
      pull_requests: "read",
      issues: "read",
      metadata: "read"
    }
  },
  "sign-in": {
    description: "people sign in through the App inside Mini Apps (github-user routes), approve pull requests and comment",
    permissions: { pull_requests: "write", issues: "write", metadata: "read" },
    signIn: true
  }
};
var DEFAULT_PRESET = "sessions";
var EVENT_PERMISSION = {
  issues: "issues",
  pull_request: "pull_requests",
  release: "contents"
};
var MAX_APP_NAME = 34;
function presetPermissions(presets) {
  const permissions = {};
  let signIn = false;
  for (const name of presets) {
    const preset = Object.hasOwn(PERMISSION_PRESETS, name) ? PERMISSION_PRESETS[name] : void 0;
    if (preset === void 0) {
      return `no preset ${JSON.stringify(name)} (${Object.keys(PERMISSION_PRESETS).join(", ")})`;
    }
    for (const [permission, level] of Object.entries(preset.permissions)) {
      if (permissions[permission] !== "write") {
        permissions[permission] = level;
      }
    }
    signIn ||= preset.signIn === true;
  }
  return { permissions, signIn };
}
__name(presetPermissions, "presetPermissions");
function buildManifest(input) {
  const combined = presetPermissions(input.presets.length === 0 ? [DEFAULT_PRESET] : input.presets);
  if (typeof combined === "string") {
    throw new Error(combined);
  }
  const { permissions, signIn } = combined;
  const events = GITHUB_WEBHOOK_EVENTS.filter((event) => {
    const needs = EVENT_PERMISSION[event];
    return needs !== void 0 && permissions[needs] !== void 0;
  });
  const callbacks = signIn ? [...new Set(input.callbackUrls ?? [])] : [];
  return {
    name: input.name,
    url: input.homepage ?? "https://github.com/zmij/teleclaude",
    ...input.description !== void 0 && { description: input.description },
    redirect_url: input.redirectUrl,
    // Installable only on the account that owns it: the bot's own App.
    public: false,
    default_permissions: permissions,
    ...input.publicUrl !== void 0 && events.length > 0 && {
      // Its own path: the listener verifies its deliveries with its own secret.
      hook_attributes: { url: `${input.publicUrl}${appWebhookPath(input.name)}`, active: true },
      default_events: events
    },
    ...callbacks.length > 0 && {
      callback_urls: callbacks.slice(0, 10),
      request_oauth_on_install: false
    }
  };
}
__name(buildManifest, "buildManifest");
function manifestFormAction(org, state) {
  const base = org === void 0 ? "https://github.com/settings/apps/new" : `https://github.com/organizations/${encodeURIComponent(org)}/settings/apps/new`;
  return `${base}?state=${encodeURIComponent(state)}`;
}
__name(manifestFormAction, "manifestFormAction");
function installLink(slug) {
  return `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`;
}
__name(installLink, "installLink");
function manifestPage(manifest, action, nonce, botName) {
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src ${STYLE_SRC}; form-action https://github.com; base-uri 'none'`;
  const body = layoutPage({
    botName,
    head: `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    body: `<form id="f" method="post" action="${escapeHtml2(action)}"><input type="hidden" name="manifest" value="${escapeHtml2(JSON.stringify(manifest))}"><h1>Create a GitHub App</h1><p>The bot is creating the GitHub App <b class="name">${escapeHtml2(manifest.name)}</b>. GitHub opens next: check the name there and confirm.</p><p class="muted">If GitHub doesn't open by itself, press the button.</p><div class="actions"><button class="btn btn-primary" type="submit">Continue to GitHub</button></div></form>`,
    scripts: `<script nonce="${nonce}">document.getElementById("f").submit();</script>`
  });
  return {
    body,
    headers: {
      "content-security-policy": `${csp}; frame-ancestors 'none'`,
      "referrer-policy": "no-referrer",
      "cache-control": "no-store"
    }
  };
}
__name(manifestPage, "manifestPage");
function resultPage(botName, title, lines, link, tone = "plain") {
  const icon = tone === "ok" ? "\u2713" : tone === "error" ? "\u2715" : "";
  const body = layoutPage({
    botName,
    body: `<div class="${tone}"><h1>` + (icon === "" ? "" : `<span class="icon" aria-hidden="true">${icon}</span>`) + `${escapeHtml2(title)}</h1>` + lines.map((line) => `<p>${escapeHtml2(line)}</p>`).join("") + (link === void 0 ? "" : `<div class="actions"><a class="btn btn-primary" href="${escapeHtml2(link.url)}">${escapeHtml2(link.text)}</a></div>`) + `</div>`
  });
  return {
    body,
    headers: {
      "content-security-policy": `default-src 'none'; style-src ${STYLE_SRC}; base-uri 'none'; frame-ancestors 'none'`,
      "referrer-policy": "no-referrer",
      "cache-control": "no-store"
    }
  };
}
__name(resultPage, "resultPage");

// extensions/github/config-edit.ts
var import_yaml6 = __toESM(require_dist(), 1);
import { readFileSync as readFileSync2 } from "node:fs";
import { readFile as readFile3 } from "node:fs/promises";

// src/shared/config-edit.ts
var import_yaml5 = __toESM(require_dist(), 1);
import { randomBytes } from "node:crypto";
import { chmod, open, readFile as readFile2, rename, rm, stat as stat2 } from "node:fs/promises";
import path3 from "node:path";
var ConfigEditError = class extends Error {
  static {
    __name(this, "ConfigEditError");
  }
};
function backupStamp(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "").replaceAll("-", "").replaceAll(":", "").replace("T", "-");
}
__name(backupStamp, "backupStamp");
async function replaceFile(file, text4, mode) {
  const temp = path3.join(
    path3.dirname(file),
    `.${path3.basename(file)}.${randomBytes(6).toString("hex")}.tmp`
  );
  const handle = await open(temp, "wx", 384);
  try {
    await handle.writeFile(text4, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await chmod(temp, mode & 511);
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
__name(replaceFile, "replaceFile");
async function writeExclusive(file, text4) {
  const handle = await open(file, "wx", 384);
  try {
    await handle.writeFile(text4, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}
__name(writeExclusive, "writeExclusive");
async function readConfigDocument(file) {
  const original = await readFile2(file, "utf8");
  const info = await stat2(file);
  const doc = (0, import_yaml5.parseDocument)(original, { keepSourceTokens: false });
  if (doc.errors.length > 0) {
    throw new ConfigEditError(`${file} has YAML errors; fix them first`);
  }
  return { original, mode: info.mode, doc };
}
__name(readConfigDocument, "readConfigDocument");
function documentText(doc, original) {
  return preservingText(original, doc);
}
__name(documentText, "documentText");
async function writeConfigEdit(input) {
  const { file, original, mode, text: text4 } = input;
  const backup = `${file}.bak-${backupStamp((input.now ?? Date.now)())}`;
  try {
    await writeExclusive(backup, original);
  } catch (error) {
    throw new ConfigEditError(
      `couldn't write the backup ${backup}: ${error.code ?? error.message}`
    );
  }
  await replaceFile(file, text4, mode);
  try {
    input.check(await (input.readBack ?? ((f) => readFile2(f, "utf8")))(file));
  } catch (error) {
    await replaceFile(file, original, mode);
    throw new ConfigEditError(
      `${error.message}; the config was put back from ${backup}`
    );
  }
  return backup;
}
__name(writeConfigEdit, "writeConfigEdit");

// extensions/github/config-edit.ts
var NEW_ROLE_DISPATCH = "first-available";
async function configuredAppNames(file, section) {
  const doc = (0, import_yaml6.parseDocument)(await readFile3(file, "utf8"));
  const access2 = accessPath(doc.getIn(section, true), section);
  const apps = doc.getIn([...access2, "apps"], true);
  return (0, import_yaml6.isSeq)(apps) ? apps.items.flatMap((item) => nameOf(item)) : [];
}
__name(configuredAppNames, "configuredAppNames");
function nameOf(item) {
  if (!(0, import_yaml6.isMap)(item)) {
    return [];
  }
  const name = item.get("name");
  return typeof name === "string" ? [name] : [];
}
__name(nameOf, "nameOf");
function accessPath(bot, section) {
  if (!(0, import_yaml6.isMap)(bot)) {
    throw new ConfigEditError(
      `${section.join(".")} isn't in the config file (a bot from managed-bots.yaml can't take Apps)`
    );
  }
  const legacy = bot.get("github", true);
  if (legacy !== void 0 && legacy !== null && !((0, import_yaml6.isScalar)(legacy) && legacy.value === null)) {
    return [...section, "github"];
  }
  return [...section, "extensions", "github"];
}
__name(accessPath, "accessPath");
async function readBotSetup(file, section) {
  const doc = (0, import_yaml6.parseDocument)(await readFile3(file, "utf8"));
  const bot = doc.getIn(section, true);
  const access2 = accessPath(bot, section);
  const accessValue = doc.getIn(access2, true)?.toJSON?.();
  const github = isPlain(accessValue) ? accessValue : {};
  let holder = (0, import_yaml6.isMap)(bot) ? bot.toJSON() : {};
  const settings = botSettingsFile(holder, section.join("."), file);
  if (settings !== void 0) {
    const values = (0, import_yaml6.parseDocument)(await readFile3(settings, "utf8")).toJSON();
    if (isPlain(values)) {
      holder = { ...holder, ...values };
    }
  }
  const strings = /* @__PURE__ */ __name((value2) => Array.isArray(value2) ? value2.filter((item) => typeof item === "string") : [], "strings");
  const roles2 = isPlain(holder.roles) ? holder.roles : {};
  const profiles = isPlain(holder.sandboxes) ? holder.sandboxes : {};
  const creators = isPlain(holder.creators) ? holder.creators : {};
  const reposOf = /* @__PURE__ */ __name((value2) => strings(isPlain(value2) ? value2.repos : void 0).map((repo) => repo.toLowerCase()), "reposOf");
  return {
    apps: Array.isArray(github.apps) ? github.apps.flatMap(
      (entry) => isPlain(entry) && typeof entry.name === "string" ? [entry.name] : []
    ) : [],
    repos: strings(github.repos).map((repo) => repo.toLowerCase()),
    roles: Object.entries(roles2).filter(([name]) => name !== "default").map(([name, value2]) => {
      const app = isPlain(value2) ? value2["github-app"] : void 0;
      return { name, ...typeof app === "string" && { githubApp: app } };
    }),
    sandboxRepos: [
      ...new Set([...Object.values(profiles), ...Object.values(creators)].flatMap(reposOf))
    ]
  };
}
__name(readBotSetup, "readBotSetup");
function isPlain(value2) {
  return value2 !== null && typeof value2 === "object" && !Array.isArray(value2);
}
__name(isPlain, "isPlain");
function check(text4, file, section, settings) {
  let bots;
  try {
    bots = parseConfig(text4, file, void 0, {
      readFile: /* @__PURE__ */ __name((read) => settings !== void 0 && read === settings.file ? settings.text : readFileSync2(read, "utf8"), "readFile")
    });
  } catch (error) {
    throw new ConfigEditError(`the config wouldn't load: ${error.message}`);
  }
  const canonical = section[0] === "telegram-test" ? `test:${section[1]}` : section[1];
  const invalid = bots.invalidBots?.get(canonical);
  if (invalid !== void 0) {
    throw new ConfigEditError(`the bot's section wouldn't load: ${invalid}`);
  }
  const doc = (0, import_yaml6.parseDocument)(text4);
  const at = accessPath(doc.getIn(section, true), section);
  const node = doc.getIn(at, true);
  try {
    parseGithubAccess((0, import_yaml6.isMap)(node) ? node.toJSON() : {}, at.join("."), (f) => f);
  } catch (error) {
    throw new ConfigEditError(
      `the bot's GitHub section wouldn't load: ${error.message}`
    );
  }
}
__name(check, "check");
function mapAt(doc, at) {
  const node = doc.getIn(at, true);
  if ((0, import_yaml6.isMap)(node)) {
    return node;
  }
  doc.setIn(at, doc.createNode({}));
  return doc.getIn(at, true);
}
__name(mapAt, "mapAt");
function editRepos(doc, at, add, remove) {
  const node = doc.getIn(at, true);
  if (node !== void 0 && node !== null && !(0, import_yaml6.isSeq)(node) && !isNullScalar(node)) {
    throw new ConfigEditError(`${at.join(".")} isn't a list; fix it first`);
  }
  const drop = new Set(remove.map((repo) => repo.toLowerCase()));
  const has = /* @__PURE__ */ __name((item) => {
    const value2 = (0, import_yaml6.isScalar)(item) ? item.value : item;
    return typeof value2 === "string" ? value2.toLowerCase() : void 0;
  }, "has");
  let list3 = (0, import_yaml6.isSeq)(node) ? node : void 0;
  if (list3 !== void 0) {
    list3.items = list3.items.filter((item) => !drop.has(has(item) ?? ""));
  }
  const present = new Set((list3?.items ?? []).map(has));
  const missing = [...new Set(add.map((repo) => repo.toLowerCase()))].filter(
    (repo) => !present.has(repo) && !drop.has(repo)
  );
  if (missing.length === 0) {
    return;
  }
  if (list3 === void 0) {
    doc.setIn(at, doc.createNode(missing));
    list3 = doc.getIn(at, true);
    return;
  }
  for (const repo of missing) {
    list3.add(doc.createNode(repo));
  }
}
__name(editRepos, "editRepos");
function isNullScalar(node) {
  return (0, import_yaml6.isScalar)(node) && node.value === null;
}
__name(isNullScalar, "isNullScalar");
async function setGithubTokenFile(input) {
  const { file, section } = input;
  const config = await readConfigDocument(file);
  const doc = config.doc;
  const access2 = accessPath(doc.getIn(section, true), section);
  const node = mapAt(doc, access2);
  if (node.get("token-file") === input.tokenFile && !node.has("token-env") && !node.has("token-command") && !node.has("token-ttl-minutes")) {
    return { replaced: "token-file" };
  }
  let replaced;
  for (const key of ["token-env", "token-command", "token-file"]) {
    if (node.has(key)) {
      replaced ??= key;
      if (key !== "token-file") {
        node.delete(key);
      }
    }
  }
  node.delete("token-ttl-minutes");
  node.set("token-file", input.tokenFile);
  const text4 = documentText(doc, config.original);
  check(text4, file, section);
  const backup = await writeConfigEdit({
    file,
    original: config.original,
    mode: config.mode,
    text: text4,
    check: /* @__PURE__ */ __name((written) => check(written, file, section), "check"),
    ...input.now !== void 0 && { now: input.now },
    ...input.readBack !== void 0 && { readBack: input.readBack }
  });
  return { backup, ...replaced !== void 0 && { replaced } };
}
__name(setGithubTokenFile, "setGithubTokenFile");
async function addGithubApp(input) {
  const { file, section, entry } = input;
  const config = await readConfigDocument(file);
  const doc = config.doc;
  const access2 = accessPath(doc.getIn(section, true), section);
  const accessNode = doc.getIn(access2, true);
  if (accessNode !== void 0 && !(0, import_yaml6.isMap)(accessNode)) {
    doc.setIn(access2, doc.createNode({}));
  }
  const apps = doc.getIn([...access2, "apps"], true);
  if (apps !== void 0 && apps !== null && !(0, import_yaml6.isSeq)(apps)) {
    throw new ConfigEditError(`${[...access2, "apps"].join(".")} isn't a list; fix it first`);
  }
  if ((0, import_yaml6.isSeq)(apps)) {
    if (apps.items.some((item) => nameOf(item).includes(entry.name))) {
      throw new ConfigEditError(`the bot already has a GitHub App named ${entry.name}`);
    }
    apps.add(doc.createNode(entry));
  } else {
    doc.setIn([...access2, "apps"], doc.createNode([entry]));
  }
  let webhookSecret = "none";
  if (input.webhookSecretFile !== void 0) {
    const webhooks = doc.getIn([...section, "webhooks"], true);
    if ((0, import_yaml6.isMap)(webhooks)) {
      const github = webhooks.get("github", true);
      if (github === void 0 || github === null || (0, import_yaml6.isScalar)(github) && github.value === null) {
        doc.setIn(
          [...section, "webhooks", "github"],
          doc.createNode({ "secret-file": input.webhookSecretFile })
        );
        webhookSecret = "set";
      } else {
        webhookSecret = "kept";
      }
    }
  }
  const add = input.repos ?? [];
  const remove = input.removeRepos ?? [];
  if (add.length > 0 || remove.length > 0) {
    editRepos(doc, [...access2, "repos"], add, remove);
  }
  const edits = [{ file, ...config, text: "" }];
  const binding = input.binding ?? { kind: "bot" };
  if (binding.kind === "role") {
    const bot = doc.getIn(section, true);
    let target = {
      edit: edits[0],
      base: [...section]
    };
    if ((0, import_yaml6.isMap)(bot) && !bot.has("roles")) {
      const settings2 = botSettingsFile(bot.toJSON(), section.join("."), file);
      if (settings2 !== void 0) {
        const read = await readConfigDocument(settings2);
        if ((0, import_yaml6.isMap)(read.doc.contents) && read.doc.contents.has("roles")) {
          const edit2 = { file: settings2, ...read, text: "" };
          edits.push(edit2);
          target = { edit: edit2, base: [] };
        }
      }
    }
    const holder = target.edit.doc;
    const at = [...target.base, "roles", binding.role];
    const existing = holder.getIn(at, true);
    if (existing === void 0 || existing === null || isNullScalar(existing)) {
      if (binding.create !== true) {
        throw new ConfigEditError(`the bot defines no role ${binding.role}`);
      }
      holder.setIn(at, holder.createNode({ dispatch: NEW_ROLE_DISPATCH }));
    }
    mapAt(holder, at).set("github-app", entry.name);
  }
  for (const edit2 of edits) {
    edit2.text = documentText(edit2.doc, edit2.original);
  }
  const [main, settings] = edits;
  const settingsText = settings === void 0 ? void 0 : { file: settings.file, text: settings.text };
  check(main.text, file, section, settingsText);
  const backup = await writeConfigEdit({
    file,
    original: main.original,
    mode: main.mode,
    text: main.text,
    check: /* @__PURE__ */ __name((written) => check(written, file, section, settingsText), "check"),
    ...input.now !== void 0 && { now: input.now },
    ...input.readBack !== void 0 && { readBack: input.readBack }
  });
  if (settings === void 0) {
    return { backup, webhookSecret };
  }
  let settingsBackup;
  try {
    settingsBackup = await writeConfigEdit({
      file: settings.file,
      original: settings.original,
      mode: settings.mode,
      text: settings.text,
      check: /* @__PURE__ */ __name(() => check(main.text, file, section), "check"),
      ...input.now !== void 0 && { now: input.now },
      ...input.readBack !== void 0 && { readBack: input.readBack }
    });
  } catch (error) {
    await replaceFile(file, main.original, main.mode);
    throw new ConfigEditError(`${error.message}; ${file} was put back from ${backup}`);
  }
  return { backup, settingsBackup, webhookSecret };
}
__name(addGithubApp, "addGithubApp");

// extensions/github/proxy.ts
import { execFile as execFile2 } from "node:child_process";
import { readFile as readFile4 } from "node:fs/promises";
var GITHUB_API2 = "https://api.github.com";
var FRESH_MS = 3e4;
var MAX_CACHED = 200;
var MAX_BODY_BYTES = 4 * 1024 * 1024;
var TIMEOUT_MS = 15e3;
var REREAD_MS = 6e4;
var PASSED_HEADERS = [
  "etag",
  "link",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "x-ratelimit-used",
  "x-ratelimit-resource"
];
var QUERY_RULES = {
  state: /^(open|closed|all)$/,
  sort: /^(created|updated|comments|popularity|long-running)$/,
  direction: /^(asc|desc)$/,
  per_page: /^(100|[1-9][0-9]?)$/,
  page: /^(100|[1-9][0-9]?)$/,
  // Label names: printable text without control characters, comma-separated.
  labels: new RegExp("^\\P{Cc}{1,200}$", "u"),
  since: /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(\.\d{1,3})?(Z|[+-]\d{2}:\d{2}))?$/
};
var NUMBER = /^[1-9][0-9]{0,9}$/;
var SHA = /^[0-9a-fA-F]{7,64}$/;
function allowedPath(segments) {
  const [a, b, c, ...more] = segments;
  if (more.length > 0) {
    return false;
  }
  if (a === void 0) {
    return true;
  }
  switch (a) {
    case "issues":
      return b === void 0 || NUMBER.test(b) && (c === void 0 || c === "comments") || b === "comments" && c === void 0;
    case "pulls":
      return b === void 0 || NUMBER.test(b) && (c === void 0 || c === "comments" || c === "commits");
    case "labels":
      return b === void 0;
    case "commits":
      return b === void 0 || SHA.test(b) && c === void 0;
    default:
      return false;
  }
}
__name(allowedPath, "allowedPath");
function checkQuery(query) {
  const seen = /* @__PURE__ */ new Set();
  for (const [key, value2] of query) {
    const rule = QUERY_RULES[key];
    if (rule === void 0) {
      return { ok: false, reason: `${key} isn't a query parameter github routes pass` };
    }
    if (seen.has(key)) {
      return { ok: false, reason: `${key} is given twice` };
    }
    seen.add(key);
    if (!rule.test(value2)) {
      return { ok: false, reason: `${key} has a value github routes don't pass` };
    }
  }
  return { ok: true };
}
__name(checkQuery, "checkQuery");
var GithubProxy = class {
  static {
    __name(this, "GithubProxy");
  }
  #deps;
  #fetch;
  #now;
  #cache = /* @__PURE__ */ new Map();
  #token;
  #pending;
  constructor(deps) {
    this.#deps = deps;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
  }
  /** Whether the bot has a token source configured. */
  get configured() {
    return this.#deps.config !== void 0;
  }
  /** Whether apps may read this repository (lower-case owner/name). */
  allows(repo) {
    return this.#deps.config?.repos.includes(repo.toLowerCase()) ?? false;
  }
  /**
   * One read for a route: `repo` is the route's, `segments` the raw path after
   * the route's name, `query` the page's. `ifNoneMatch` is the page's own
   * validator, answered 304 when it still holds.
   */
  async get(repo, segments, query, ifNoneMatch) {
    const config = this.#deps.config;
    if (!hasGithubAccess(config)) {
      return fail(503, "unavailable", NO_GITHUB_ACCESS);
    }
    if (config === void 0 || !this.allows(repo)) {
      return fail(403, "forbidden", "the bot doesn't let apps read that repository");
    }
    if (!allowedPath(segments)) {
      return fail(
        404,
        "not_found",
        "github routes read only the repository, issues, pulls, labels and commits"
      );
    }
    const checked = checkQuery(query);
    if (!checked.ok) {
      return fail(400, "bad_request", checked.reason);
    }
    const [owner, name] = repo.toLowerCase().split("/");
    const sorted = new URLSearchParams([...query].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
    const search = sorted.toString();
    const url = new URL(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}${segments.map((part) => `/${part}`).join("")}`,
      GITHUB_API2
    );
    url.search = search;
    if (url.origin !== GITHUB_API2) {
      return fail(404, "not_found", "not a GitHub read");
    }
    const key = url.pathname + url.search;
    const cached = this.#cache.get(key);
    const now = this.#now();
    if (cached !== void 0 && now - cached.at < FRESH_MS) {
      return this.#answer(cached, ifNoneMatch);
    }
    const token = config.token !== void 0 ? await this.#currentToken() : await this.#deps.appToken?.(repo.toLowerCase()).catch(() => void 0);
    if (token === void 0) {
      return fail(503, "unavailable", "the bot's GitHub token couldn't be read");
    }
    let response;
    try {
      response = await this.#fetch(url, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "teleclaude",
          authorization: `Bearer ${token.reveal()}`,
          ...cached?.etag !== void 0 && { "if-none-match": cached.etag }
        }
      });
    } catch (cause) {
      this.#log("github.proxy.failed", `GitHub didn't answer: ${cause.name}`, repo, key);
      if (cached !== void 0) {
        return this.#answer(cached, ifNoneMatch);
      }
      return fail(502, "unavailable", "GitHub didn't answer");
    }
    const headers = passed(response.headers);
    if (response.status === 304 && cached !== void 0) {
      cached.at = now;
      Object.assign(cached.headers, rateHeaders(headers));
      this.#log("github.proxy", "revalidated", repo, key, 304);
      return this.#answer(cached, ifNoneMatch);
    }
    if (response.status === 200) {
      const body = await readCapped(response);
      if (body === void 0) {
        return fail(502, "unavailable", "GitHub's answer is too big", headers);
      }
      const entry = {
        status: 200,
        body,
        headers,
        etag: response.headers.get("etag") ?? void 0,
        at: now
      };
      this.#remember(key, entry);
      this.#log("github.proxy", "fetched", repo, key, 200);
      return this.#answer(entry, ifNoneMatch);
    }
    await response.body?.cancel().catch(() => void 0);
    this.#log("github.proxy", "refused", repo, key, response.status);
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (response.status === 429 || response.status === 403 && remaining === "0") {
      const reset = Number(response.headers.get("x-ratelimit-reset"));
      const retry = response.headers.get("retry-after") ?? (Number.isFinite(reset) && reset > 0 ? String(Math.max(1, Math.ceil(reset - now / 1e3))) : "60");
      return fail(429, "rate_limited", "GitHub's rate limit for the bot's token is used up", {
        ...headers,
        "retry-after": retry
      });
    }
    if (response.status === 401) {
      this.#token = void 0;
      return fail(502, "unavailable", "GitHub refused the bot's token", headers);
    }
    if (response.status === 404 || response.status === 403) {
      return fail(404, "not_found", "GitHub has nothing there the bot's token may read", headers);
    }
    if (response.status === 422) {
      return fail(400, "bad_request", "GitHub refused the query", headers);
    }
    return fail(502, "unavailable", `GitHub answered ${response.status}`, headers);
  }
  #answer(entry, ifNoneMatch) {
    if (entry.etag !== void 0 && ifNoneMatch !== void 0 && ifNoneMatch === entry.etag) {
      return { status: 304, headers: { ...entry.headers } };
    }
    return { status: 200, body: entry.body, headers: { ...entry.headers } };
  }
  #remember(key, entry) {
    this.#cache.delete(key);
    this.#cache.set(key, entry);
    while (this.#cache.size > MAX_CACHED) {
      const oldest = this.#cache.keys().next().value;
      if (oldest === void 0) {
        break;
      }
      this.#cache.delete(oldest);
    }
  }
  /** Takes a reloaded access (its repositories and token source); what it read before is forgotten. */
  update(config) {
    this.#deps = { ...this.#deps, config };
    this.#token = void 0;
    this.#cache.clear();
  }
  /** The bot's own token, from its token source (none without one). */
  async ownToken() {
    return this.#deps.config?.token === void 0 ? void 0 : this.#currentToken();
  }
  async #currentToken() {
    if (this.#token !== void 0 && this.#now() < this.#token.until) {
      return this.#token.value;
    }
    this.#pending ??= this.#readToken().finally(() => {
      this.#pending = void 0;
    });
    return this.#pending;
  }
  async #readToken() {
    const source = this.#deps.config?.token;
    let raw;
    try {
      if (source.kind === "env") {
        raw = (this.#deps.env ?? process.env)[source.name];
      } else if (source.kind === "file") {
        raw = await (this.#deps.readFile ?? ((file) => readFile4(file, "utf8")))(source.path);
      } else {
        raw = await (this.#deps.runCommand ?? runTokenCommand)(source.argv);
      }
    } catch (cause) {
      this.#deps.log?.(
        "github.token.failed",
        `the GitHub token couldn't be read (${source.kind}: ${cause.name})`,
        { source: source.kind }
      );
      return void 0;
    }
    const value2 = raw?.trim();
    if (value2 === void 0 || value2 === "" || /\s/.test(value2)) {
      this.#deps.log?.(
        "github.token.failed",
        `the GitHub token's ${source.kind} gave no usable token`,
        { source: source.kind }
      );
      return void 0;
    }
    const secret = new Secret(value2);
    this.#token = {
      value: secret,
      until: this.#now() + (source.kind === "command" ? source.ttlMs : REREAD_MS)
    };
    return secret;
  }
  #log(event, text4, repo, path8, status) {
    this.#deps.log?.(event, text4, { repo, path: path8, ...status !== void 0 && { status } });
  }
};
function fail(status, code2, message, headers = {}) {
  return { status, code: code2, message, headers: rateHeaders(headers) };
}
__name(fail, "fail");
function passed(headers) {
  const out = {};
  for (const name of PASSED_HEADERS) {
    const value2 = headers.get(name);
    if (value2 !== null) {
      out[name] = value2;
    }
  }
  return out;
}
__name(passed, "passed");
function rateHeaders(headers) {
  const out = {};
  for (const [name, value2] of Object.entries(headers)) {
    if (name.startsWith("x-ratelimit-") || name === "retry-after") {
      out[name] = value2;
    }
  }
  return out;
}
__name(rateHeaders, "rateHeaders");
async function readCapped(response) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    await response.body?.cancel().catch(() => void 0);
    return void 0;
  }
  const reader = response.body?.getReader();
  if (reader === void 0) {
    return Buffer.alloc(0);
  }
  const chunks = [];
  let size = 0;
  for (; ; ) {
    const { done, value: value2 } = await reader.read();
    if (done) {
      break;
    }
    size += value2.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => void 0);
      return void 0;
    }
    chunks.push(Buffer.from(value2));
  }
  return Buffer.concat(chunks);
}
__name(readCapped, "readCapped");
function runTokenCommand(argv) {
  const [program, ...args] = argv;
  return new Promise((resolve, reject) => {
    execFile2(
      program,
      args,
      { timeout: TIMEOUT_MS, maxBuffer: 64 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error !== null) {
          const failure2 = new Error("the token command failed");
          failure2.name = error.name === "Error" ? "CommandFailed" : error.name;
          reject(failure2);
          return;
        }
        resolve(stdout);
      }
    );
  });
}
__name(runTokenCommand, "runTokenCommand");

// extensions/github/session-tokens.ts
import { createPrivateKey, createSign } from "node:crypto";
import { readFile as readFile5, stat as stat3 } from "node:fs/promises";
function configuredSource(token) {
  return token.kind === "env" ? "token-env" : token.kind === "file" ? "token-file" : "token-command";
}
__name(configuredSource, "configuredSource");
function configuredToken(source) {
  return `the bot's configured GitHub token${source === void 0 ? "" : ` (${source})`}`;
}
__name(configuredToken, "configuredToken");
var TokenRefusal = class extends Error {
  static {
    __name(this, "TokenRefusal");
  }
};
var EXPIRY_MARGIN_MS = 5 * 6e4;
var INSTALLATION_MS = 10 * 6e4;
var TIMEOUT_MS2 = 15e3;
var SessionTokens = class {
  static {
    __name(this, "SessionTokens");
  }
  #deps;
  #fetch;
  #now;
  #keys = /* @__PURE__ */ new Map();
  /** `<app> <owner/name>` → where it is installed. */
  #installations = /* @__PURE__ */ new Map();
  /** `<app> <installation id> <owner/name>` → its token, narrowed to that repository. */
  #tokens = /* @__PURE__ */ new Map();
  #minting = /* @__PURE__ */ new Map();
  #looking = /* @__PURE__ */ new Map();
  /** Configured repositories none of the Apps is installed on, as last seen. */
  #uncovered = /* @__PURE__ */ new Set();
  /** Per App, the configured repositories it isn't installed on, as last seen. */
  #gaps = /* @__PURE__ */ new Map();
  constructor(deps) {
    this.#deps = deps;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
  }
  /**
   * Takes a reloaded config: its Apps, repositories and token source. What was
   * looked up and minted for the Apps before is forgotten, so a changed App
   * (a new key) is asked afresh.
   */
  update(next) {
    const { ownSource: _ownSource, ...rest } = this.#deps;
    this.#deps = {
      ...rest,
      apps: next.apps,
      repos: next.repos,
      ...next.ownSource !== void 0 && { ownSource: next.ownSource }
    };
    this.#keys.clear();
    this.#installations.clear();
    this.#tokens.clear();
    this.#uncovered.clear();
    this.#gaps.clear();
  }
  /** The Apps that mint installation tokens: those with a key (sign-in-only Apps never do). */
  get #tokenApps() {
    return this.#deps.apps.filter(canMintTokens);
  }
  /** Whether sessions get App tokens (else the bot's own, when it has one). */
  get usesApps() {
    return this.#tokenApps.length > 0;
  }
  /** Whether there is any way to GitHub: an App, or a configured token source. */
  get hasAccess() {
    return this.usesApps || this.#deps.ownSource !== void 0;
  }
  /** A status line: whom the sessions act as on GitHub. */
  describe() {
    const keyless = this.#deps.apps.filter((app) => !canMintTokens(app)).map((app) => app.name);
    const signIn = keyless.length === 0 ? "" : `; sign-in only (no key, never used for tokens): ${keyless.join(", ")}`;
    if (!this.hasAccess) {
      return `on, but ${NO_GITHUB_ACCESS}; sessions get no GitHub token until then${signIn}`;
    }
    const apps = this.#tokenApps;
    if (apps.length > 0) {
      const names = apps.map((app) => app.name).join(", ");
      const line = `sessions get GitHub App installation tokens (github_token, teleclaude git-credential) and act as the App on GitHub: ${names}${signIn}`;
      const uncovered = this.#deps.repos.filter((repo) => this.#uncovered.has(repo));
      const gaps = apps.length < 2 ? "" : apps.map((app) => [app.name, this.gaps(app.name)]).filter(([, repos2]) => repos2.length > 0).map(([name, repos2]) => `; ${name} isn't installed on ${repos2.join(", ")}`).join("");
      if (uncovered.length === 0) {
        return `${line}${gaps}`;
      }
      return `${line}${gaps}; no App is installed on ${uncovered.join(", ")}: ${this.#deps.ownSource === void 0 ? "sessions get no token there (install the App)" : `sessions get ${configuredToken(this.#deps.ownSource)} there`}`;
    }
    return `sessions get ${configuredToken(this.#deps.ownSource)} as it is (github_token, teleclaude git-credential): they act on GitHub as whoever it belongs to${signIn}`;
  }
  /** The configured token, as a session's answer carries it. */
  #configured() {
    return {
      kind: "configured",
      ...this.#deps.ownSource !== void 0 && { source: this.#deps.ownSource }
    };
  }
  /**
   * A token for `repo` (owner/name; needed with Apps), chosen as {@link TokenAsk}
   * says (a string names the App). Throws a TokenRefusal saying why there is none.
   */
  async token(repo, asked = {}) {
    const ask = typeof asked === "string" ? { app: asked } : asked;
    const app = ask.app;
    const sandbox = ask.sandbox === true;
    const roleApps = ask.roles ?? [];
    if (repo !== void 0 && !GITHUB_REPO.test(repo)) {
      throw new TokenRefusal(`${JSON.stringify(repo)} is not owner/name`);
    }
    if (!this.hasAccess) {
      throw new TokenRefusal(NO_GITHUB_ACCESS);
    }
    if (repo !== void 0 && !this.#deps.repos.includes(repo.toLowerCase())) {
      throw new TokenRefusal(
        `${repo.toLowerCase()} isn't configured for this bot (its extensions.github.repos${this.#deps.repos.length === 0 ? " lists none" : `: ${this.#deps.repos.join(", ")}`})`
      );
    }
    if (sandbox && app !== void 0 && !roleApps.some((bound) => bound.app === app)) {
      throw new TokenRefusal(
        roleApps.length === 0 ? "a sandbox session names no GitHub App: it acts as its roles' App (none of its roles has one), else the bot's default App" : `a sandbox session acts as its roles' GitHub App (${[...new Set(roleApps.map((bound) => bound.app))].join(", ")}), never another`
      );
    }
    const keyless = app === void 0 ? void 0 : this.#deps.apps.find((a) => a.name === app);
    if (keyless !== void 0 && !canMintTokens(keyless)) {
      throw new TokenRefusal(signInOnly(keyless.name));
    }
    const apps = this.#tokenApps;
    if (apps.length === 0) {
      if (sandbox) {
        throw new TokenRefusal(
          "this bot has no GitHub App with a key, and a sandbox session gets no configured token: add an App (/github_app) and bind it to one of its roles"
        );
      }
      if (app !== void 0) {
        throw new TokenRefusal(
          `this bot has no GitHub App ${app}: sessions get ${configuredToken(this.#deps.ownSource)} (leave app out)`
        );
      }
      const own2 = await this.#deps.ownToken?.();
      if (own2 === void 0) {
        throw new TokenRefusal("the bot's GitHub token couldn't be read (see its status)");
      }
      return {
        token: own2,
        as: this.#configured(),
        why: "the bot has no GitHub App",
        ...roleApps.length > 0 && {
          note: `your roles name a GitHub App (${roleApps.map((bound) => `${bound.role}: ${bound.app}`).join(", ")}), but the bot has none that mints tokens: this is ${configuredToken(this.#deps.ownSource)}`
        }
      };
    }
    if (repo === void 0) {
      throw new TokenRefusal(
        "name the repository (owner/name): the bot's GitHub Apps are installed per repository"
      );
    }
    const lower = repo.toLowerCase();
    if (app !== void 0) {
      const named = apps.find((candidate) => candidate.name === app);
      if (named === void 0) {
        throw new TokenRefusal(
          `this bot has no GitHub App ${app} (its Apps: ${apps.map((a) => a.name).join(", ")})`
        );
      }
      const installation = await this.#installation(named, lower);
      if (installation === void 0) {
        throw new TokenRefusal(
          `the GitHub App ${app} isn't installed on ${lower}: install it there`
        );
      }
      return { ...await this.#mint(named, installation, lower), why: "the App you named" };
    }
    const missed = [];
    for (const bound of roleApps) {
      const candidate = apps.find((entry) => entry.name === bound.app);
      if (candidate === void 0) {
        const known2 = this.#deps.apps.some((entry) => entry.name === bound.app);
        missed.push(
          known2 ? `role ${bound.role}'s App ${bound.app} is sign-in only (no key): it mints no installation tokens` : `role ${bound.role}'s App ${bound.app} isn't one of the bot's Apps`
        );
        continue;
      }
      const installation = await this.#installation(candidate, lower);
      if (installation === void 0) {
        missed.push(`role ${bound.role}'s App ${bound.app} isn't installed on ${lower}`);
        continue;
      }
      return {
        ...await this.#mint(candidate, installation, lower),
        why: `the App of your role ${bound.role}`
      };
    }
    if (missed.length > 0 && sandbox) {
      throw new TokenRefusal(`${missed.join("; ")}: install it there`);
    }
    for (const candidate of apps) {
      const installation = await this.#installation(candidate, lower);
      if (installation !== void 0) {
        this.#uncovered.delete(lower);
        return {
          ...await this.#mint(candidate, installation, lower),
          why: `the bot's default App for ${lower} (the first of its Apps installed there)${roleApps.length === 0 ? ": none of your roles has an App" : ""}`,
          ...missed.length > 0 && {
            note: `${missed.join("; ")}, so this is the bot's default App ${candidate.name}`
          }
        };
      }
    }
    const names = apps.map((a) => a.name).join(", ");
    const notInstalled = `${apps.length === 1 ? `the GitHub App ${names} isn't` : `none of the bot's GitHub Apps (${names}) is`} installed on ${lower}`;
    this.#uncovered.add(lower);
    if (sandbox) {
      throw new TokenRefusal(`${notInstalled}: install it there`);
    }
    const own = await this.#deps.ownToken?.();
    if (own === void 0) {
      throw new TokenRefusal(
        `${notInstalled}, and the bot has no token of its own to fall back to: install the App on ${lower}`
      );
    }
    this.#deps.log?.(
      "github.session_token.fallback",
      "no App installed: the bot's configured token",
      { repo: lower }
    );
    return {
      token: own,
      as: this.#configured(),
      why: `no App is installed on ${lower}`,
      note: `${notInstalled}, so this is ${configuredToken(this.#deps.ownSource)}, not an App's: you act on GitHub as whoever it belongs to there. Install the App on ${lower} to act as the App.`
    };
  }
  /**
   * Looks up which configured repositories none of the Apps is installed on,
   * for status. Errors are logged, never thrown.
   */
  async checkCoverage() {
    if (!this.usesApps) {
      return;
    }
    for (const repo of this.#deps.repos) {
      try {
        let covered = false;
        for (const app of this.#tokenApps) {
          const gaps = this.#gaps.get(app.name) ?? /* @__PURE__ */ new Set();
          this.#gaps.set(app.name, gaps);
          if (await this.#installation(app, repo) !== void 0) {
            covered = true;
            gaps.delete(repo);
          } else {
            gaps.add(repo);
          }
        }
        if (covered) {
          this.#uncovered.delete(repo);
        } else {
          this.#uncovered.add(repo);
        }
      } catch (error) {
        this.#deps.log?.("github.session_token.coverage.failed", "couldn't check an App", {
          repo,
          error: error.message
        });
      }
    }
  }
  /**
   * An App was installed, or its installation changed (a webhook's `installation` or
   * `installation_repositories`): forgets where the Apps are installed and checks again, so status
   * doesn't keep a gap from before the install.
   */
  async installationsChanged() {
    this.#installations.clear();
    await this.checkCoverage();
  }
  /** The configured repositories an App isn't installed on, as the last check saw. */
  gaps(app) {
    const gaps = this.#gaps.get(app);
    return gaps === void 0 ? [] : this.#deps.repos.filter((repo) => gaps.has(repo));
  }
  /** Where `app` is installed for `repo`; undefined where it isn't. */
  async #installation(app, repo) {
    const key = `${app.name} ${repo}`;
    const known2 = this.#installations.get(key);
    if (known2 !== void 0 && this.#now() - known2.at < INSTALLATION_MS) {
      return known2;
    }
    const pending = this.#looking.get(key);
    if (pending !== void 0) {
      return pending;
    }
    const looking = this.#lookUp(app, repo, key).finally(() => {
      this.#looking.delete(key);
    });
    this.#looking.set(key, looking);
    return looking;
  }
  async #lookUp(app, repo, key) {
    const answer = await this.#call(app, `/repos/${repo}/installation`, void 0, repo);
    if (answer === void 0) {
      this.#installations.delete(key);
      return void 0;
    }
    const value2 = answer;
    if (typeof value2.id !== "number") {
      throw new TokenRefusal(`GitHub answered without an installation for ${repo}`);
    }
    const installation = {
      id: value2.id,
      ...typeof value2.account?.login === "string" && { account: value2.account.login },
      at: this.#now()
    };
    this.#installations.set(key, installation);
    return installation;
  }
  async #mint(app, installation, repo) {
    const key = `${app.name} ${installation.id} ${repo}`;
    const held = this.#tokens.get(key);
    if (held !== void 0 && this.#now() < held.until) {
      const { until: _until, ...token } = held;
      return token;
    }
    const pending = this.#minting.get(key);
    if (pending !== void 0) {
      return pending;
    }
    const minting = (async () => {
      const answer = await this.#call(
        app,
        `/app/installations/${installation.id}/access_tokens`,
        "POST",
        void 0,
        // Narrowed to the repository asked for (its name, without the owner).
        { repositories: [repo.slice(repo.indexOf("/") + 1)] }
      );
      if (answer === void 0 || typeof answer.token !== "string" || answer.token === "") {
        throw new TokenRefusal(`GitHub minted no token for the App ${app.name}`);
      }
      const expiresAt = typeof answer.expires_at === "string" ? answer.expires_at : void 0;
      const expires = expiresAt === void 0 ? Number.NaN : Date.parse(expiresAt);
      const permissions = typeof answer.permissions === "object" && answer.permissions !== null ? Object.fromEntries(
        Object.entries(answer.permissions).filter(
          (entry) => typeof entry[1] === "string"
        )
      ) : {};
      const token = {
        token: new Secret(answer.token),
        ...expiresAt !== void 0 && { expiresAt },
        as: {
          kind: "app",
          app: app.name,
          ...installation.account !== void 0 && { account: installation.account },
          permissions,
          ...typeof answer.repository_selection === "string" && {
            repositories: answer.repository_selection
          }
        }
      };
      const until = Number.isFinite(expires) ? expires - EXPIRY_MARGIN_MS : this.#now() + 50 * 6e4;
      this.#tokens.set(key, { ...token, until });
      this.#deps.log?.("github.session_token.minted", "minted a GitHub App token for sessions", {
        app: app.name,
        installation: installation.id,
        repo
      });
      return token;
    })().finally(() => {
      this.#minting.delete(key);
    });
    this.#minting.set(key, minting);
    return minting;
  }
  /**
   * One request as the App (its JWT); undefined on a 404 of an installation
   * lookup. Errors name the App and the status, never the key or a token.
   */
  async #call(app, path8, method, repo, body) {
    const jwt = appJwt(app.appId, await this.#key(app), this.#now());
    let response;
    try {
      response = await this.#fetch(new URL(path8, GITHUB_API2), {
        method: method ?? "GET",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS2),
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${jwt}`,
          "x-github-api-version": "2022-11-28",
          "user-agent": "teleclaude",
          ...body !== void 0 && { "content-type": "application/json" }
        },
        ...body !== void 0 && { body: JSON.stringify(body) }
      });
    } catch (error) {
      throw new TokenRefusal(`GitHub couldn't be reached: ${error.name}`);
    }
    if (response.status === 404 && repo !== void 0) {
      return void 0;
    }
    if (!response.ok) {
      this.#deps.log?.("github.session_token.failed", "GitHub refused the App", {
        app: app.name,
        status: response.status
      });
      throw new TokenRefusal(
        response.status === 401 ? `GitHub refused the App ${app.name}'s signature (401): check its app-id, its key and the clock` : `GitHub answered ${response.status} for the App ${app.name}`
      );
    }
    try {
      return await response.json();
    } catch {
      throw new TokenRefusal(`GitHub's answer for the App ${app.name} wasn't JSON`);
    }
  }
  async #key(app) {
    const known2 = this.#keys.get(app.keyFile);
    if (known2 !== void 0) {
      return known2;
    }
    let key;
    try {
      key = await (this.#deps.readKey ?? readPrivateKey)(app.keyFile);
    } catch (error) {
      throw new TokenRefusal(`the App ${app.name}'s key: ${error.message}`);
    }
    this.#keys.set(app.keyFile, key);
    return key;
  }
};
async function readPrivateKey(file) {
  let info;
  try {
    info = await stat3(file);
  } catch {
    throw new Error(`cannot read ${file}`);
  }
  if (!info.isFile()) {
    throw new Error(`${file} is not a file`);
  }
  if (process.platform !== "win32" && (info.mode & 63) !== 0) {
    throw new Error(`${file} may be read by others; chmod 600 it`);
  }
  try {
    return createPrivateKey(await readFile5(file));
  } catch {
    throw new Error(`${file} is not a PEM private key`);
  }
}
__name(readPrivateKey, "readPrivateKey");
function appJwt(appId, key, now) {
  const b64 = /* @__PURE__ */ __name((value2) => Buffer.from(JSON.stringify(value2)).toString("base64url"), "b64");
  const seconds = Math.floor(now / 1e3);
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iat: seconds - 60,
    exp: seconds + 540,
    iss: appId
  })}`;
  return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(key, "base64url")}`;
}
__name(appJwt, "appJwt");
function describeToken(token, repo) {
  const as = token.as.kind === "configured" ? `${configuredToken(token.as.source)}, not an App's: you act on GitHub as whoever it belongs to` : `an installation token of the GitHub App ${token.as.app}${token.as.account === void 0 ? "" : ` on ${token.as.account}`}: you act as the App's bot on GitHub${Object.keys(token.as.permissions).length === 0 ? "" : ` (permissions: ${Object.entries(token.as.permissions).map(([name, level]) => `${name}:${level}`).join(", ")})`}`;
  return [
    `GitHub token${repo === void 0 ? "" : ` for ${repo}`}, ${as}${token.expiresAt === void 0 ? "" : `; it expires at ${token.expiresAt}`}.`,
    ...token.why === void 0 ? [] : [`Why this one: ${token.why}.`],
    ...token.note === void 0 ? [] : [`Note: ${token.note}`],
    token.token.reveal(),
    "",
    "Use it as GH_TOKEN for gh, or let git get it itself with `teleclaude git-credential` (the teleclaude:extensions skill says how). Keep it out of files, commits, logs and messages."
  ].join("\n");
}
__name(describeToken, "describeToken");

// extensions/github/app-create.ts
var APP_MODES = ["exposed", "local", "manual"];
var NEW_APP_PATH = "/github/app/new";
var CREATED_APP_PATH = "/github/app/created";
var OPEN_APP_PATH = "/github/app/open";
var FLOW_MS = 30 * 6e4;
var MAX_KEY_BYTES = 64 * 1024;
var TIMEOUT_MS3 = 15e3;
var NEW_APP_NAME = new RegExp(`^[a-z0-9][a-z0-9-]{0,${MAX_APP_NAME - 1}}$`);
var ORG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
var SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
var CODE = /^[A-Za-z0-9_-]{1,200}$/;
var CreateRefusal = class extends Error {
  static {
    __name(this, "CreateRefusal");
  }
};
var AppCreator = class {
  static {
    __name(this, "AppCreator");
  }
  #deps;
  #fetch;
  #now;
  #flows = /* @__PURE__ */ new Map();
  #byState = /* @__PURE__ */ new Map();
  constructor(deps) {
    this.#deps = deps;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
  }
  /** The bot's name on its pages. */
  get #botName() {
    return this.#deps.botName ?? "teleclaude";
  }
  /** The mode a flow would take: the one named, else the best that can work. */
  modeFor(asked) {
    if (asked !== void 0) {
      return asked;
    }
    if (this.#deps.publicUrl !== void 0) {
      return "exposed";
    }
    const browser = this.#deps.hasBrowser ?? (() => process.platform === "darwin" || Boolean(process.env.DISPLAY) || Boolean(process.env.WAYLAND_DISPLAY));
    return browser() ? "local" : "manual";
  }
  /** Whether a mode can work here: undefined, or why not. */
  modeProblem(mode) {
    if (mode === "exposed" && this.#deps.publicUrl === void 0) {
      return "the bot has no public URL (webhooks: in config.yaml and apps.public-url)";
    }
    if (mode === "local" && this.modeFor(void 0) === "manual") {
      return "the bot runs where no browser can open (no display)";
    }
    return void 0;
  }
  /** Whether the bot's listener has a public URL (the webhook and the exposed mode). */
  get hasPublicUrl() {
    return this.#deps.publicUrl !== void 0;
  }
  /** Where the key files go: the name check looks for `<slug>.pem` there. */
  get keyDir() {
    const config = this.#deps.config;
    return this.#deps.keyDir ?? (config === void 0 ? void 0 : path4.dirname(config.file));
  }
  /**
   * Starts a flow; throws a CreateRefusal saying why it can't. `watch` hears
   * every change of it (the form's progress); while it returns true, the
   * owner gets no messages of the flow's own. With `replace`, a flow of the
   * same name still waiting is cancelled (its link dies) rather than refused.
   * An exposed flow nobody watches sends the owner its link.
   */
  async start(request, options = {}) {
    const watch = options.watch;
    const config = this.#deps.config;
    if (config === void 0) {
      throw new CreateRefusal(
        "this bot's section isn't in the config file (a managed bot): add the App by hand"
      );
    }
    if (!NEW_APP_NAME.test(request.name)) {
      throw new CreateRefusal(
        `name the App with lower-case letters, digits and - (up to ${MAX_APP_NAME})`
      );
    }
    if (request.org !== void 0 && !ORG.test(request.org)) {
      throw new CreateRefusal("org must be a GitHub organization's login");
    }
    const permissions = presetPermissions(request.presets);
    if (typeof permissions === "string") {
      throw new CreateRefusal(permissions);
    }
    const mode = this.modeFor(request.mode);
    if (mode === "exposed" && this.#deps.publicUrl === void 0) {
      throw new CreateRefusal(
        "the exposed mode needs the bot's listener with apps.public-url (webhooks: and apps:)"
      );
    }
    let written;
    try {
      written = await configuredAppNames(config.file, config.section);
    } catch (error) {
      throw new CreateRefusal(`the config file: ${error.message}`);
    }
    if ([...written, ...this.#deps.apps()].includes(request.name)) {
      throw new CreateRefusal(`the bot already has a GitHub App named ${request.name}`);
    }
    const waiting = [...this.#flows.values()].filter(
      (other) => other.request.name === request.name && other.status.status === "waiting"
    );
    if (waiting.length > 0 && options.replace !== true) {
      throw new CreateRefusal(
        `an App named ${request.name} is being created already (flow ${waiting.map((other) => other.id).join(", ")}): cancel that flow first`
      );
    }
    const callbackUrls = permissions.signIn ? (request.signInApps ?? []).map((id2) => {
      const url = this.#deps.appUrl(id2);
      if (url === void 0) {
        throw new CreateRefusal(`the bot has no Mini App ${id2} (for sign-in)`);
      }
      return `${url}_tc/github/callback`;
    }) : [];
    const id = randomBytes2(9).toString("base64url");
    const state = randomBytes2(24).toString("base64url");
    const expiresAt = this.#now() + (this.#deps.flowMs ?? FLOW_MS);
    const flow = {
      id,
      state,
      request,
      mode,
      ...watch !== void 0 && { watch },
      // The redirect is set below, once it is known.
      manifest: void 0,
      expiresAt,
      status: { status: "waiting", mode, expiresAt: new Date(expiresAt).toISOString() }
    };
    const hook = request.webhook === false ? void 0 : this.#deps.publicUrl;
    const manifestWith = /* @__PURE__ */ __name((redirectUrl) => buildManifest({
      name: request.name,
      presets: request.presets,
      redirectUrl,
      ...hook !== void 0 && { publicUrl: hook },
      callbackUrls
    }), "manifestWith");
    let replaced;
    for (const other of waiting) {
      this.cancel(other.id, "replaced");
      replaced = other.id;
    }
    let started;
    if (mode === "exposed") {
      const base = this.#deps.publicUrl;
      flow.manifest = manifestWith(`${base}${CREATED_APP_PATH}`);
      const link = `${base}${NEW_APP_PATH}?state=${encodeURIComponent(state)}`;
      started = {
        flow: id,
        mode,
        link,
        openPage: `${base}${OPEN_APP_PATH}?state=${encodeURIComponent(state)}`,
        expiresAt: flow.status.status === "waiting" ? flow.status.expiresAt : "",
        text: `Open ${link} to create the GitHub App ${request.name} on GitHub${request.org === void 0 ? "" : ` for ${request.org}`}; GitHub brings you back to the bot. The link works once, until ${new Date(expiresAt).toISOString()}.`
      };
    } else if (mode === "local") {
      const listener = await this.#listen(flow);
      flow.close = listener.close;
      flow.manifest = manifestWith(`http://127.0.0.1:${listener.port}/created`);
      const file = await this.#writeForm(flow);
      started = {
        flow: id,
        mode,
        file,
        link: pathToFileURL(file).href,
        expiresAt: new Date(expiresAt).toISOString(),
        text: `Open ${pathToFileURL(file).href} in a browser on the bot's machine to create the GitHub App ${request.name}; GitHub brings you back to 127.0.0.1:${listener.port}, which waits until ${new Date(expiresAt).toISOString()}. If your browser is elsewhere, start again with mode manual.`
      };
    } else {
      flow.manifest = manifestWith(
        request.org === void 0 ? "https://github.com/settings/apps" : `https://github.com/organizations/${request.org}/settings/apps`
      );
      const file = await this.#writeForm(flow);
      started = {
        flow: id,
        mode,
        file,
        expiresAt: new Date(expiresAt).toISOString(),
        text: `The manual mode: nothing can reach teleclaude back, so the owner creates the App from the form file (sent to them in Telegram, and at ${file}), then downloads its private key on GitHub and sends the .pem to the bot in its private chat. The bot deletes that message at once and keeps only the key file.`
      };
    }
    if (replaced !== void 0) {
      started.replaced = replaced;
    }
    flow.started = started;
    this.#flows.set(id, flow);
    this.#byState.set(state, flow);
    flow.timer = setTimeout(() => this.#expire(flow), expiresAt - this.#now());
    flow.timer.unref?.();
    this.#deps.log.info("github.app_create.started", "a GitHub App is being created", {
      flow: id,
      mode,
      app: request.name,
      // The form's choices, as sent (its message keeps only the first text): never a secret.
      webhook: flow.manifest.hook_attributes !== void 0,
      purpose: request.presets.join(","),
      for: request.binding?.kind ?? "bot",
      owner: request.org === void 0 ? "own-account" : "org",
      repos: request.repos?.length ?? 0
    });
    if (mode === "manual") {
      void this.#manual(flow);
    } else if (mode === "exposed" && watch === void 0) {
      started.toldOwner = await this.#sendLink(flow, started);
    }
    return started;
  }
  /** Sends the owner an exposed flow's link (started from a session or the CLI); whether it went. */
  async #sendLink(flow, started) {
    const link = started.link;
    try {
      await this.#deps.owner.send(
        `Create the GitHub App ${flow.request.name}${flow.request.org === void 0 ? "" : ` for ${flow.request.org}`} on GitHub: open it below (or copy ${link} into a browser where you're signed in to GitHub); GitHub brings you back to the bot. The link works once, until ${started.expiresAt}.`,
        [[this.#deps.owner.url("\u{1F310} Open GitHub", started.openPage ?? link)]]
      );
      return true;
    } catch (error) {
      this.#deps.log.warn("github.app_create.link_not_sent", "couldn't send the owner the link", {
        flow: flow.id,
        error: error.message
      });
      return false;
    }
  }
  /** Where a flow is; undefined for a flow this switchboard doesn't know. */
  state(id) {
    return this.#flows.get(id)?.status;
  }
  /** A flow still waiting: what its starter was given (its link again); else undefined. */
  waiting(id) {
    const flow = this.#flows.get(id);
    return flow?.status.status === "waiting" ? flow.started : void 0;
  }
  /**
   * Ends a flow still waiting for GitHub, killing its link: the form's Cancel
   * or the name taken there (`form`: the form says so itself), the tool's
   * cancel, or a form of the same name taking over (`replaced`). Its watcher
   * hears it, unless the form cancelled it. Whether it was waiting.
   */
  cancel(id, by = "form") {
    const flow = this.#flows.get(id);
    if (flow === void 0 || flow.status.status !== "waiting") {
      return false;
    }
    flow.status = { status: "cancelled" };
    this.#deps.log.info("github.app_create.cancelled", "a GitHub App flow was cancelled", {
      flow: id,
      by
    });
    this.#end(flow);
    if (by !== "form") {
      this.#changed(flow);
    }
    return true;
  }
  /**
   * The read-only checks of the created App (docs/design/github-app-form.md#checking-the-new-app),
   * with its JWT: `GET /app` (its id, slug and owner as created), `GET
   * /app/installations` (where it is installed), and on each installation an
   * installation token and `GET /installation/repositories` (which repositories
   * it reaches, against those picked); then, when the bot loaded the App, a
   * session token for a picked repository it reaches. Nothing that writes. A
   * failed check is a ✕ line with GitHub's reason; this throws only when the
   * App's key can't be read.
   */
  async checkInstallation(id) {
    const flow = this.#flows.get(id);
    if (flow?.created === void 0 || flow.status.status !== "created") {
      throw new Error("no App of this flow to check");
    }
    const created = flow.status.app;
    const { keyFile, appId } = flow.created;
    let key;
    try {
      key = createPrivateKey2(await readFile6(keyFile));
    } catch (error) {
      throw new Error(
        `the App's key couldn't be read: ${error.code ?? error.message}`
      );
    }
    const jwt = appJwt(String(appId), key, this.#now());
    const checks = [];
    try {
      const app = await this.#api("/app", "GET", jwt);
      const owner = typeof app.owner?.login === "string" ? app.owner.login : void 0;
      const problems = [
        ...app.id === appId ? [] : [`its id is ${String(app.id)}, not ${appId}`],
        ...app.slug === created.slug ? [] : [`its slug is ${String(app.slug)}, not ${created.slug}`],
        ...created.owner === void 0 || owner?.toLowerCase() === created.owner.toLowerCase() ? [] : [`it is owned by ${owner ?? "nobody GitHub names"}, not ${created.owner}`]
      ];
      checks.push(
        problems.length === 0 ? {
          ok: true,
          line: `GitHub knows the App: ${created.slug} (id ${appId})${owner === void 0 ? "" : `, owned by ${owner}`}.`
        } : { ok: false, line: `GitHub's App doesn't match: ${problems.join("; ")}.` }
      );
    } catch (error) {
      checks.push({ ok: false, line: `The App (GET /app): ${error.message}.` });
    }
    let listed;
    try {
      listed = await this.#api("/app/installations?per_page=100", "GET", jwt);
    } catch (error) {
      checks.push({
        ok: false,
        line: `Its installations (GET /app/installations): ${error.message}.`
      });
      return this.#installed(flow, created.install?.installations ?? [], checks, false);
    }
    const installations = (Array.isArray(listed) ? listed : []).flatMap((raw) => {
      const installation = installationOf(raw);
      return installation === void 0 ? [] : [installation];
    });
    if (installations.length === 0) {
      checks.push({ ok: false, line: "Not installed yet: install it, then press Done." });
      return this.#installed(flow, [], checks, true);
    }
    const seen = [];
    const reached = [];
    let unknown = false;
    for (const installation of installations) {
      let repos2;
      try {
        const minted = await this.#api(
          `/app/installations/${installation.id}/access_tokens`,
          "POST",
          jwt
        );
        if (typeof minted.token !== "string") {
          throw new Error("GitHub gave no installation token");
        }
        const page2 = await this.#api(
          "/installation/repositories?per_page=100",
          "GET",
          minted.token
        );
        repos2 = repoNames(page2.repositories);
      } catch (error) {
        unknown = true;
        checks.push({
          ok: false,
          line: `Its repositories on ${installation.account}: ${error.message}.`
        });
      }
      reached.push(...repos2 ?? []);
      seen.push({
        id: installation.id,
        account: installation.account,
        repos: installation.selection === "all" ? "all" : repos2 ?? []
      });
    }
    checks.push({
      ok: true,
      line: `Installed on ${seen.map(
        (installation) => `${installation.account} (${installation.repos === "all" ? "all its repositories" : `${installation.repos.length} ${installation.repos.length === 1 ? "repository" : "repositories"}`})`
      ).join(", ")}.`
    });
    const missing = missingFrom(created.repos, seen);
    if (!unknown) {
      if (created.repos.length === 0) {
        checks.push({
          ok: true,
          line: `It reaches ${reached.length === 0 ? "no repositories" : reached.slice(0, 10).join(", ")}${reached.length > 10 ? ` and ${reached.length - 10} more` : ""}; none were asked for.`
        });
      } else if (missing.length === 0) {
        checks.push({
          ok: true,
          line: `It reaches the repositories asked for: ${created.repos.join(", ")}.`
        });
      } else {
        checks.push({
          ok: false,
          line: `It doesn't reach ${missing.join(", ")}${reached.length === 0 ? "" : ` (it reaches ${reached.slice(0, 10).join(", ")}${reached.length > 10 ? ", \u2026" : ""})`}: add them to the installation on GitHub.`
        });
      }
    }
    const repo = created.repos.find((picked) => !missing.includes(picked));
    if (this.#deps.sessionToken !== void 0 && created.loaded?.live === true && repo !== void 0) {
      try {
        await this.#deps.sessionToken(created.name, repo);
        checks.push({ ok: true, line: `The bot mints its tokens for sessions (on ${repo}).` });
      } catch (error) {
        checks.push({
          ok: false,
          line: `The bot can't mint its tokens for sessions on ${repo}: ${error.message}.`
        });
      }
    }
    return this.#installed(flow, seen, checks, true);
  }
  /**
   * An `installation` (or `installation_repositories`) webhook delivery: when it
   * is a created App's, the flow notes where it was installed.
   */
  installationEvent(event, payload) {
    if (event !== "installation" && event !== "installation_repositories") {
      return;
    }
    const value2 = payload ?? {};
    const installation = installationOf(value2.installation);
    if (installation?.appId === void 0) {
      return;
    }
    const flow = [...this.#flows.values()].find(
      (candidate) => candidate.created?.appId === installation.appId
    );
    if (flow === void 0 || flow.status.status !== "created") {
      return;
    }
    if (value2.action === "deleted") {
      return;
    }
    const listed = repoNames(
      event === "installation" ? value2.repositories : value2.repositories_added
    );
    const before = flow.status.app.install?.installations.find(
      (seen) => seen.id === installation.id
    );
    const earlier = before === void 0 || before.repos === "all" ? [] : before.repos;
    const repos2 = installation.selection === "all" ? "all" : [.../* @__PURE__ */ new Set([...earlier, ...listed])];
    const others = (flow.status.app.install?.installations ?? []).filter(
      (seen) => seen.id !== installation.id
    );
    this.#installed(flow, [
      ...others,
      { id: installation.id, account: installation.account, repos: repos2 }
    ]);
    this.#check(flow);
  }
  #installed(flow, installations, checks, listed) {
    if (flow.status.status !== "created") {
      throw new Error("no App of this flow");
    }
    const install = {
      installations,
      missing: missingFrom(flow.status.app.repos, installations),
      ...checks !== void 0 && { checks },
      ...listed === false && { listed }
    };
    flow.status = { status: "created", app: { ...flow.status.app, install } };
    this.#deps.log.info("github.app_create.installed", "a created GitHub App's installations", {
      flow: flow.id,
      installations: installations.length,
      missing: install.missing.length
    });
    this.#changed(flow);
    return install;
  }
  /** Tells the flow's watcher; false when there is none, or it is gone. */
  #changed(flow) {
    const watch = flow.watch;
    if (watch === void 0) {
      return false;
    }
    try {
      if (watch(flow.status)) {
        return true;
      }
    } catch (error) {
      this.#deps.log.warn("github.app_create.watch_failed", "a flow's watcher failed", {
        flow: flow.id,
        error: error.message
      });
    }
    delete flow.watch;
    return false;
  }
  /** The exposed mode's endpoints: the opener, the form's page and GitHub's redirect. */
  endpoints() {
    return [
      {
        path: OPEN_APP_PATH,
        methods: ["GET"],
        handle: /* @__PURE__ */ __name(async (request) => {
          const flow = this.#waiting(request.query.get("state"), "exposed");
          if (flow === void 0 || flow.status.status !== "waiting") {
            return page(
              404,
              resultPage(
                this.#botName,
                "Link expired",
                [
                  "This link has expired or was already used. Start creating the App again from Telegram."
                ],
                void 0,
                "error"
              )
            );
          }
          if (flow.status.opened !== true) {
            flow.status = { ...flow.status, opened: true };
            this.#changed(flow);
          }
          const base = this.#deps.publicUrl;
          const link = `${base}${NEW_APP_PATH}?state=${encodeURIComponent(flow.state)}`;
          return page(
            200,
            openerPage(flow.request.name, link, randomBytes2(16).toString("base64"), this.#botName)
          );
        }, "handle")
      },
      {
        path: NEW_APP_PATH,
        methods: ["GET"],
        handle: /* @__PURE__ */ __name(async (request) => {
          const flow = this.#waiting(request.query.get("state"), "exposed");
          if (flow === void 0) {
            return page(
              404,
              resultPage(
                this.#botName,
                "Link expired",
                [
                  "This link has expired or was already used. Start creating the App again from Telegram."
                ],
                void 0,
                "error"
              )
            );
          }
          const nonce = randomBytes2(16).toString("base64");
          return page(
            200,
            manifestPage(
              flow.manifest,
              manifestFormAction(flow.request.org, flow.state),
              nonce,
              this.#botName
            )
          );
        }, "handle")
      },
      {
        path: CREATED_APP_PATH,
        methods: ["GET"],
        handle: /* @__PURE__ */ __name(async (request) => page(...await this.#redirected(request.query, "exposed")), "handle")
      }
    ];
  }
  /** Stops every flow (the switchboard stops). */
  stop() {
    for (const flow of this.#flows.values()) {
      this.#end(flow);
    }
  }
  #waiting(state, mode) {
    if (state === null) {
      return void 0;
    }
    const flow = this.#byState.get(state);
    return flow !== void 0 && flow.mode === mode && flow.status.status === "waiting" && this.#now() < flow.expiresAt ? flow : void 0;
  }
  /** GitHub's redirect with a code: checked, exchanged once, and answered with a page. */
  async #redirected(query, mode) {
    const flow = this.#waiting(query.get("state"), mode);
    if (flow === void 0) {
      const repeat = this.#redirectedBefore(query.get("state"), mode);
      if (repeat !== void 0) {
        return repeat;
      }
      this.#deps.log.warn("github.app_create.bad_state", "a redirect came with an unknown state", {
        mode
      });
      return [
        400,
        resultPage(
          this.#botName,
          "Link not recognised",
          ["The bot isn't waiting for this link: it has expired, or was already used."],
          void 0,
          "error"
        )
      ];
    }
    const code2 = query.get("code");
    if (code2 === null || !CODE.test(code2)) {
      return [
        400,
        resultPage(
          this.#botName,
          "Nothing from GitHub",
          ["GitHub sent no code back, so the App couldn't be set up. Start again from Telegram."],
          void 0,
          "error"
        )
      ];
    }
    flow.status = { status: "working" };
    this.#byState.delete(flow.state);
    this.#changed(flow);
    const done = await this.#finish(flow, () => this.#convert(code2));
    if (done.status === "created") {
      return [
        200,
        resultPage(
          this.#botName,
          `Created ${done.app.name}`,
          [
            `The GitHub App ${done.app.name} (ID ${done.app.id}) is created and its key is saved.`,
            "Install it next; the bot has sent the rest to its owner in Telegram."
          ],
          { text: `Install ${done.app.name}`, url: done.app.installLink },
          "ok"
        )
      ];
    }
    return [
      500,
      resultPage(
        this.#botName,
        "Not finished",
        [done.status === "failed" ? done.error : "The App couldn't be set up."],
        void 0,
        "error"
      )
    ];
  }
  /**
   * A redirect whose flow already took its code (its state is a secret only
   * GitHub's redirect carries): the page says where that flow is. Undefined
   * for a state no flow had.
   */
  #redirectedBefore(state, mode) {
    if (state === null) {
      return void 0;
    }
    const flow = [...this.#flows.values()].find(
      (candidate) => candidate.state === state && candidate.mode === mode
    );
    const status = flow?.status.status;
    if (flow === void 0 || status !== "working" && status !== "created") {
      return void 0;
    }
    this.#deps.log.info("github.app_create.repeated_redirect", "GitHub's redirect came again", {
      flow: flow.id,
      status
    });
    if (flow.status.status === "created") {
      const app = flow.status.app;
      return [
        200,
        resultPage(
          this.#botName,
          `Created ${app.name}`,
          [
            `The GitHub App ${app.name} (ID ${app.id}) is created and its key is saved.`,
            "Install it next; the bot has sent the rest to its owner in Telegram."
          ],
          { text: `Install ${app.name}`, url: app.installLink },
          "ok"
        )
      ];
    }
    return [
      200,
      resultPage(
        this.#botName,
        "Setting it up",
        ["The bot got the App from GitHub and is setting it up: the rest comes in Telegram."],
        void 0,
        "ok"
      )
    ];
  }
  /** The manual mode: the form to the owner, then the key from them. */
  async #manual(flow) {
    try {
      await this.#deps.owner.file(
        flow.file,
        `The form to create the GitHub App ${flow.request.name}: open it in a browser.`
      );
    } catch (error) {
      this.#deps.log.warn("github.app_create.form_not_sent", "couldn't send the form", {
        flow: flow.id,
        error: error.message
      });
    }
    await this.#deps.owner.send(
      [
        `Creating the GitHub App ${flow.request.name} the manual way: nothing can reach teleclaude back from GitHub here. This is the poor way: the key travels through Telegram.`,
        `1. Open the form file (above, or ${flow.file}) in a browser and create the App on GitHub.`,
        "2. On the App's page on GitHub, under Private keys, generate a private key: a .pem file downloads.",
        "3. Send that .pem to me here, as a file, with the App's ID (on the App's page, under About) as its caption. I save it as the App's key, delete your message at once, and keep no copy of it in Telegram or in my store.",
        `I wait until ${new Date(flow.expiresAt).toISOString()}.`
      ].join("\n")
    );
    const claim = this.#deps.owner.takeDocument({
      timeoutMs: flow.expiresAt - this.#now(),
      maxBytes: MAX_KEY_BYTES,
      accepts: /* @__PURE__ */ __name((name) => name?.toLowerCase().endsWith(".pem") === true, "accepts")
    });
    flow.close = claim.cancel;
    let taken;
    try {
      taken = await claim.document;
    } catch (error) {
      await this.#fail(flow, `the key couldn't be taken: ${error.message}`);
      return;
    }
    if (taken === void 0) {
      return;
    }
    if (!taken.deleted) {
      await this.#deps.owner.send(
        "I couldn't delete your message with the key: delete it yourself now, in this chat."
      );
    }
    flow.status = { status: "working" };
    this.#changed(flow);
    const pem = taken.bytes.toString("utf8");
    taken.bytes.fill(0);
    const appId = taken.caption?.trim().match(/^[1-9][0-9]{0,15}$/)?.[0];
    if (appId === void 0) {
      await this.#fail(
        flow,
        "the key came without the App's ID as its caption: start again, and send the key with the ID (on the App's page, under About) as the caption"
      );
      return;
    }
    await this.#finish(flow, () => this.#fromKey(pem, appId));
  }
  /**
   * The App behind a private key and the id the owner gave: GitHub's GET /app
   * with a JWT the key signs, which also proves the key is that App's.
   */
  async #fromKey(pem, appId) {
    let key;
    try {
      key = createPrivateKey2(pem);
    } catch {
      throw new Error("that file isn't a PEM private key");
    }
    const answer = await this.#api("/app", "GET", appJwt(appId, key, this.#now()));
    const value2 = answer;
    if (value2.id !== Number(appId) || typeof value2.slug !== "string" || !SLUG.test(value2.slug)) {
      throw new Error("GitHub didn't confirm the key is that App's");
    }
    return {
      id: value2.id,
      slug: value2.slug,
      name: typeof value2.name === "string" ? value2.name : value2.slug,
      ...ownerOf(value2.owner),
      pem,
      ...typeof value2.client_id === "string" && { clientId: value2.client_id }
    };
  }
  /**
   * Why an existing App (app-existing.ts) can't be added, before its key is
   * asked for: no config section, or an App of that name in the config
   * already (its slug is its name there). Undefined: nothing in the way.
   */
  async existingProblem(slug) {
    const config = this.#deps.config;
    if (config === void 0) {
      return "this bot's section isn't in the config file (a managed bot): add the App by hand";
    }
    if (slug === void 0) {
      return void 0;
    }
    if (!APP_NAME.test(slug)) {
      return `its name on GitHub, ${slug}, is longer than an App's name in the config takes (39): add it by hand under another name`;
    }
    let written;
    try {
      written = await configuredAppNames(config.file, config.section);
    } catch (error) {
      return `the config file: ${error.message}`;
    }
    return [...written, ...this.#deps.apps()].includes(slug) ? `the bot already has a GitHub App named ${slug}` : void 0;
  }
  /**
   * Adds an existing App (app-existing.ts) from its private key: GitHub's
   * `GET /app` with a JWT the key signs must answer with the App's id (and
   * slug, when it is known), else this throws and nothing is written. Then
   * the key is saved `0600` as `<slug>.pem` beside the config (an identical
   * file already there is kept; a different one is refused), the App goes in
   * `extensions.github.apps` (backup, edit, checks as for a created App) and
   * the config is reloaded. Never logs or answers with the key.
   */
  async useExisting(pem, expected, binding) {
    const config = this.#deps.config;
    if (config === void 0) {
      throw new CreateRefusal(
        "this bot's section isn't in the config file (a managed bot): add the App by hand"
      );
    }
    const app = await this.#fromKey(pem, String(expected.id));
    if (expected.slug !== void 0 && app.slug !== expected.slug) {
      throw new CreateRefusal(
        `that key is of the App ${app.slug}, not ${expected.slug}: generate a key on ${expected.slug}'s page`
      );
    }
    const problem = await this.existingProblem(app.slug);
    if (problem !== void 0) {
      throw new CreateRefusal(problem);
    }
    const dir = this.keyDir ?? path4.dirname(config.file);
    const keyFile = path4.join(dir, `${app.slug}.pem`);
    let kept = false;
    try {
      await mkdir(dir, { recursive: true, mode: 448 });
      const there = await lstat(keyFile).catch((error) => {
        if (error.code === "ENOENT") {
          return void 0;
        }
        throw error;
      });
      if (there !== void 0) {
        if (!there.isFile()) {
          throw new CreateRefusal(`${keyFile} is there and isn't a plain file: move it away first`);
        }
        if ((await readFile6(keyFile, "utf8")).trim() !== pem.trim()) {
          throw new CreateRefusal(
            `${keyFile} is there with another key: move it away first (the bot never replaces a key file)`
          );
        }
        kept = true;
      } else {
        await writeExclusive(keyFile, pem);
      }
    } catch (error) {
      if (error instanceof CreateRefusal) {
        throw error;
      }
      throw new CreateRefusal(
        `the key couldn't be saved in ${dir}: ${error.code ?? error.message}`
      );
    }
    const entry = { name: app.slug, "app-id": app.id, key: tildePath(keyFile) };
    let edit2;
    let editError;
    try {
      edit2 = await addGithubApp({
        file: config.file,
        section: config.section,
        entry,
        ...binding !== void 0 && { binding },
        now: this.#now
      });
    } catch (error) {
      editError = error instanceof ConfigEditError ? error.message : `the config couldn't be written: ${error.code ?? error.message}`;
    }
    let loaded;
    if (edit2 !== void 0 && this.#deps.reload !== void 0) {
      try {
        const outcome = await this.#deps.reload();
        const restart = outcome.restart.filter(
          (item) => item.startsWith("extensions.github") || item.startsWith("roles")
        );
        loaded = { live: restart.length === 0, restart };
      } catch (error) {
        loaded = { live: false, restart: [], error: error.message };
      }
    }
    this.#deps.log.info("github.app_use.added", "an existing GitHub App was added", {
      app: app.slug,
      app_id: app.id,
      key: kept ? "kept" : "written",
      config: edit2 === void 0 ? "not written" : "written",
      ...loaded !== void 0 && { live: loaded.live }
    });
    const lines = [
      `The GitHub App ${app.name} (${app.slug}, id ${app.id}${app.owner === void 0 ? "" : `, owned by ${app.owner}`}) is the bot's now: GitHub took its key.`,
      kept ? `Its private key: ${keyFile} (that file was there already, with the same key).` : `Its private key: ${keyFile}.`,
      edit2 !== void 0 ? `Added it to the bot's extensions.github.apps as ${app.slug} (backup: ${edit2.backup}${edit2.settingsBackup === void 0 ? "" : `, and ${edit2.settingsBackup}`}).${loaded === void 0 ? " Restart the bot's switchboard to load it." : loaded.live ? " The bot uses it now, without a restart." : ` Restart the bot's switchboard to load it${loaded.error !== void 0 ? ` (the config couldn't be reloaded: ${loaded.error})` : loaded.restart.length === 0 ? "" : ` (${loaded.restart.join("; ")})`}.`}` : `The config wasn't changed: ${editError}. Add it to the bot's extensions.github.apps yourself: ${JSON.stringify(entry)}`,
      `Sessions get its tokens for the repositories it is installed on and the bot lists (extensions.github.repos); install it on more: ${installLink(app.slug)}.`
    ];
    return {
      name: app.name,
      slug: app.slug,
      id: app.id,
      ...app.owner !== void 0 && { owner: app.owner },
      keyFile,
      configWritten: edit2 !== void 0,
      ...loaded !== void 0 && { loaded },
      lines
    };
  }
  /** The code's exchange: POST /app-manifests/{code}/conversions (no auth; the code is it). */
  async #convert(code2) {
    const answer = await this.#api(
      `/app-manifests/${encodeURIComponent(code2)}/conversions`,
      "POST"
    );
    const { id, slug, pem } = answer;
    if (typeof id !== "number" || typeof slug !== "string" || !SLUG.test(slug) || typeof pem !== "string" || !pem.includes("PRIVATE KEY")) {
      throw new Error("GitHub's answer had no App in it");
    }
    const text4 = /* @__PURE__ */ __name((field) => typeof field === "string" && field !== "" ? field : void 0, "text");
    const clientId = text4(answer.client_id);
    const clientSecret = text4(answer.client_secret);
    const webhookSecret = text4(answer.webhook_secret);
    return {
      id,
      slug,
      name: text4(answer.name) ?? slug,
      ...ownerOf(answer.owner),
      pem,
      ...clientId !== void 0 && { clientId },
      ...clientSecret !== void 0 && { clientSecret },
      ...webhookSecret !== void 0 && { webhookSecret }
    };
  }
  async #api(apiPath, method, bearer) {
    let response;
    try {
      response = await this.#fetch(new URL(apiPath, GITHUB_API2), {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS3),
        headers: {
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "teleclaude",
          ...bearer !== void 0 && { authorization: `Bearer ${bearer}` }
        }
      });
    } catch (error) {
      throw new Error(`GitHub couldn't be reached: ${error.name}`);
    }
    if (!response.ok) {
      throw new Error(
        response.status === 404 && apiPath.startsWith("/app-manifests/") ? "GitHub didn't take the code (used already, or over an hour old)" : response.status === 401 && apiPath === "/app" ? "GitHub refused the key for that App ID (401): check the ID and the key" : `GitHub answered ${response.status}${await githubReason(response)}`
      );
    }
    try {
      return await response.json();
    } catch {
      throw new Error("GitHub's answer wasn't JSON");
    }
  }
  /** Runs the last steps (secrets to files, the config entry) and tells the owner. */
  async #finish(flow, get) {
    let app;
    try {
      app = await get();
    } catch (error) {
      return this.#fail(flow, error.message);
    }
    const config = this.#deps.config;
    const dir = this.#deps.keyDir ?? path4.dirname(config.file);
    let keyFile;
    let clientSecretFile;
    let webhookSecretFile;
    try {
      await mkdir(dir, { recursive: true, mode: 448 });
      keyFile = await writeNew(dir, app.slug, app.id, "pem", app.pem);
      if (app.clientSecret !== void 0) {
        clientSecretFile = await writeNew(dir, app.slug, app.id, "client-secret", app.clientSecret);
      }
      if (app.webhookSecret !== void 0) {
        webhookSecretFile = await writeNew(
          dir,
          app.slug,
          app.id,
          "webhook-secret",
          app.webhookSecret
        );
      }
    } catch (error) {
      return this.#fail(
        flow,
        `the App ${app.slug} (id ${app.id}) was created on GitHub, but its key couldn't be saved in ${dir}: ${error.code ?? error.message}. Generate a new private key on the App's page on GitHub.`
      );
    }
    const signIn = presetPermissions(flow.request.presets);
    const entry = {
      name: flow.request.name,
      "app-id": app.id,
      key: tildePath(keyFile),
      ...typeof signIn !== "string" && signIn.signIn && app.clientId !== void 0 && clientSecretFile !== void 0 && {
        "client-id": app.clientId,
        "client-secret-file": tildePath(clientSecretFile)
      },
      // Its deliveries are verified with its own secret, whatever the bot-wide one is.
      ...webhookSecretFile !== void 0 && {
        "webhook-secret-file": tildePath(webhookSecretFile)
      }
    };
    let edit2;
    let editError;
    try {
      edit2 = await addGithubApp({
        file: config.file,
        section: config.section,
        entry,
        ...webhookSecretFile !== void 0 && { webhookSecretFile: tildePath(webhookSecretFile) },
        ...flow.request.binding !== void 0 && { binding: flow.request.binding },
        ...flow.request.repos !== void 0 && { repos: flow.request.repos },
        ...flow.request.removeRepos !== void 0 && { removeRepos: flow.request.removeRepos },
        now: this.#now
      });
    } catch (error) {
      editError = error instanceof ConfigEditError ? error.message : `the config couldn't be written: ${error.code ?? error.message}`;
    }
    let loaded;
    if (edit2 !== void 0 && this.#deps.reload !== void 0) {
      try {
        const outcome = await this.#deps.reload();
        const restart = outcome.restart.filter(
          (item) => item.startsWith("extensions.github") || item.startsWith("roles")
        );
        loaded = { live: restart.length === 0, restart };
      } catch (error) {
        loaded = { live: false, restart: [], error: error.message };
      }
      this.#deps.log.info("github.app_create.reloaded", "read the config again for a new App", {
        flow: flow.id,
        live: loaded.live
      });
    }
    const repos2 = flow.request.repos ?? this.#deps.repos();
    const install = await this.#installLink(app, repos2);
    const expected = flow.request.org ?? flow.request.expectedOwner;
    const otherAccount = expected !== void 0 && app.owner !== void 0 && app.owner.toLowerCase() !== expected.toLowerCase();
    const summary = {
      name: flow.request.name,
      slug: app.slug,
      id: app.id,
      keyFile,
      installLink: install.link,
      ...app.owner !== void 0 && { owner: app.owner },
      ...otherAccount && { expectedOwner: expected },
      repos: repos2,
      unselected: install.unselected,
      lines: [],
      configWritten: edit2 !== void 0,
      ...loaded !== void 0 && { loaded }
    };
    summary.lines = this.#createdLines(flow, app, summary, entry, {
      ...clientSecretFile !== void 0 && { clientSecretFile },
      ...webhookSecretFile !== void 0 && { webhookSecretFile },
      ...edit2 !== void 0 && { edit: edit2 },
      ...editError !== void 0 && { editError }
    });
    flow.created = {
      keyFile,
      appId: app.id,
      ...app.ownerId !== void 0 && { ownerId: app.ownerId }
    };
    flow.status = { status: "created", app: summary };
    this.#deps.log.info("github.app_create.created", "a GitHub App was created", {
      flow: flow.id,
      app: flow.request.name,
      app_id: app.id,
      config: edit2 === void 0 ? "not written" : "written",
      other_account: otherAccount
    });
    this.#end(flow);
    if (!this.#changed(flow)) {
      await this.#tellCreated(flow, summary);
    }
    this.#check(flow);
    return flow.status;
  }
  /** Runs the checks in the background; a failure to run them at all is logged. */
  #check(flow) {
    this.checkInstallation(flow.id).catch((error) => {
      this.#deps.log.warn("github.app_create.check_failed", "a new App couldn't be checked", {
        flow: flow.id,
        error: error.message
      });
    });
  }
  /**
   * The install link, with the owner's account and the repositories picked
   * pre-selected where their ids are known; the others are ticked by hand.
   */
  async #installLink(app, repos2) {
    if (app.ownerId === void 0) {
      return { link: installLink(app.slug), unselected: [...repos2] };
    }
    const ids = [];
    const unselected = [];
    for (const repo of repos2) {
      let id;
      try {
        id = await this.#deps.repoId?.(repo);
      } catch {
        id = void 0;
      }
      if (id === void 0) {
        unselected.push(repo);
      } else {
        ids.push(id);
      }
    }
    return { link: installUrl(app.slug, app.ownerId, ids), unselected };
  }
  async #tellCreated(flow, summary) {
    try {
      await this.#deps.owner.send(summary.lines.join("\n"), [
        [this.#deps.owner.url(`Install ${summary.name}`, summary.installLink)]
      ]);
    } catch (error) {
      this.#deps.log.warn("github.app_create.not_told", "couldn't tell the owner", {
        flow: flow.id,
        error: error.message
      });
    }
  }
  /** What is said about a created App (never a secret). */
  #createdLines(flow, app, summary, entry, files) {
    const repos2 = summary.repos;
    const foreign = app.owner === void 0 ? [] : repos2.filter((repo) => repo.split("/")[0] !== app.owner?.toLowerCase());
    const binding = flow.request.binding;
    const bound = binding === void 0 || binding.kind === "bot" ? "" : `, as the github-app of the role ${binding.role}${binding.create === true ? " (a new role, dispatch first-available)" : ""}`;
    return [
      `Created the GitHub App ${summary.name} (id ${summary.id}${app.owner === void 0 ? "" : `, owned by ${app.owner}`}).`,
      ...summary.expectedOwner === void 0 ? [] : [
        `GitHub made it for ${app.owner}, not ${summary.expectedOwner}: the browser was signed in as ${app.owner}. It is kept: use it, or delete it on GitHub (the App's settings, Advanced) and create it again signed in as ${summary.expectedOwner}.`
      ],
      `Its private key: ${summary.keyFile}.`,
      ...files.clientSecretFile === void 0 ? [] : [`Its client secret: ${files.clientSecretFile}.`],
      ...files.webhookSecretFile === void 0 ? (
        // Only when the manifest asked for a webhook (the form's Webhook on): turned off, nothing
        // is said. The manual mode never sees the secret: GitHub hands it over only to the code's exchange.
        flow.manifest.hook_attributes === void 0 || flow.mode === "manual" ? [] : [
          `The webhook was on in the form, but GitHub's answer has no webhook secret, so the App has no webhook the bot can verify: its events don't reach the bot. To have them, turn its webhook on in the App's settings on GitHub with the URL ${flow.manifest.hook_attributes.url} and a secret, and save that secret in a file only you can read, named in its entry as webhook-secret-file.`
        ]
      ) : [
        files.edit?.webhookSecret === "set" ? `Its webhook secret: ${files.webhookSecretFile}, its webhook-secret-file (its deliveries come to its own path), and set as the bot's webhooks.github.secret-file.` : files.edit?.webhookSecret === "kept" ? `Its webhook secret: ${files.webhookSecretFile}, its webhook-secret-file: its deliveries come to its own path, and the bot verifies them with it.` : `Its webhook secret: ${files.webhookSecretFile} (the bot has no webhooks: to take its deliveries).`
      ],
      files.edit !== void 0 ? `Added it to the bot's extensions.github.apps in the config${bound}${flow.request.repos === void 0 || flow.request.repos.length === 0 ? "" : ", with its repositories"} (backup: ${files.edit.backup}${files.edit.settingsBackup === void 0 ? "" : `, and ${files.edit.settingsBackup}`}).${summary.loaded === void 0 ? " Restart the bot's switchboard to load it." : summary.loaded.live ? " The bot loaded it without a restart." : ` Restart the bot's switchboard to load it${summary.loaded.error !== void 0 ? ` (the config couldn't be reloaded: ${summary.loaded.error})` : summary.loaded.restart.length === 0 ? "" : ` (${summary.loaded.restart.join("; ")})`}.`}` : `The config wasn't changed: ${files.editError}. Add it to the bot's extensions.github.apps yourself: ${JSON.stringify(entry)}`,
      repos2.length === 0 ? "The bot lists no repositories (extensions.github.repos): add the ones sessions work on." : `Install it on ${flow.request.repos === void 0 ? "the bot's repositories" : "the repositories picked"}, none of which it is on yet: ${repos2.join(", ")}.`,
      ...summary.unselected.length === 0 || summary.unselected.length === repos2.length ? [] : [`Tick these on GitHub's install page yourself: ${summary.unselected.join(", ")}.`],
      ...foreign.length === 0 ? [] : [
        `A private App installs only on its owner's account: ${foreign.join(", ")} belong to others (make the App public on GitHub, or create one there).`
      ]
    ];
  }
  async #fail(flow, error) {
    flow.status = { status: "failed", error };
    this.#deps.log.warn("github.app_create.failed", "creating a GitHub App failed", {
      flow: flow.id,
      error
    });
    this.#end(flow);
    if (this.#changed(flow)) {
      return flow.status;
    }
    try {
      await this.#deps.owner.send(`Creating the GitHub App ${flow.request.name} failed: ${error}`);
    } catch {
    }
    return flow.status;
  }
  #expire(flow) {
    if (flow.status.status === "waiting") {
      flow.status = { status: "expired" };
      this.#deps.log.info("github.app_create.expired", "a GitHub App flow timed out", {
        flow: flow.id
      });
      this.#end(flow);
      this.#changed(flow);
      return;
    }
    this.#end(flow);
  }
  /** Closes what a flow holds: its listener or claim, its timer and its form's file. */
  #end(flow) {
    this.#byState.delete(flow.state);
    if (flow.timer !== void 0) {
      clearTimeout(flow.timer);
    }
    flow.close?.();
    delete flow.close;
    if (flow.file !== void 0) {
      void rm2(flow.file, { force: true });
    }
  }
  async #writeForm(flow) {
    const file = this.#deps.dataPath(`new-app-${flow.id}.html`);
    await mkdir(path4.dirname(file), { recursive: true, mode: 448 });
    const nonce = randomBytes2(16).toString("base64");
    const { body } = manifestPage(
      flow.manifest,
      manifestFormAction(flow.request.org, flow.state),
      nonce,
      this.#botName
    );
    await writeExclusive(file, body);
    flow.file = file;
    return file;
  }
  /** The local mode's one-shot listener on 127.0.0.1, at a port the system picks. */
  async #listen(flow) {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const answer = /* @__PURE__ */ __name((status, content) => {
        response.writeHead(status, {
          "content-type": "text/html; charset=utf-8",
          ...content.headers
        });
        response.end(content.body);
      }, "answer");
      if (request.method !== "GET" || url.pathname !== "/created") {
        answer(
          404,
          resultPage(this.#botName, "Not found", ["There is nothing here."], void 0, "error")
        );
        return;
      }
      void this.#redirected(url.searchParams, "local").then(([status, content]) => {
        if (flow.status.status !== "waiting") {
          response.once("finish", () => server.closeAllConnections());
          response.setHeader("connection", "close");
        }
        answer(status, content);
      });
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    server.unref();
    const address = server.address();
    if (address === null || typeof address === "string") {
      server.close();
      throw new CreateRefusal("the local listener couldn't start");
    }
    return {
      port: address.port,
      // Answers being written finish; idle connections go at once.
      close: /* @__PURE__ */ __name(() => {
        server.close();
        server.closeIdleConnections();
      }, "close")
    };
  }
};
function page(status, content) {
  return {
    status,
    body: content.body,
    contentType: "text/html; charset=utf-8",
    headers: content.headers
  };
}
__name(page, "page");
function ownerOf(owner) {
  const value2 = owner;
  return {
    ...typeof value2?.login === "string" && { owner: value2.login },
    ...typeof value2?.id === "number" && Number.isSafeInteger(value2.id) && { ownerId: value2.id }
  };
}
__name(ownerOf, "ownerOf");
function openerPage(name, link, nonce, botName) {
  const csp = `default-src 'none'; script-src 'nonce-${nonce}' https://telegram.org; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;
  const body = layoutPage({
    botName,
    head: `<script src="https://telegram.org/js/telegram-web-app.js" nonce="${nonce}"></script>`,
    body: `<h1>Create a GitHub App</h1><p>The bot is creating the GitHub App <b class="name">${escapeHtml2(name)}</b>.</p><p class="muted">GitHub opens in your browser, where you're signed in. If it doesn't, open it or copy the link.</p><div class="actions"><a class="btn btn-primary" id="go" href="${escapeHtml2(link)}" target="_blank" rel="noreferrer">Open GitHub</a><button class="btn" id="copy" type="button">Copy the link</button></div><p class="muted note" id="note"></p>`,
    scripts: `<script nonce="${nonce}">const link=${JSON.stringify(link).replaceAll("<", "\\u003c")};const tg=window.Telegram&&window.Telegram.WebApp;const open=()=>{if(tg&&tg.openLink){tg.openLink(link)}else{window.open(link,"_blank","noreferrer")}};if(tg){tg.ready();open()}document.getElementById("go").addEventListener("click",(e)=>{e.preventDefault();open()});document.getElementById("copy").addEventListener("click",()=>{navigator.clipboard.writeText(link).then(()=>{document.getElementById("note").textContent="Copied."},()=>{document.getElementById("note").textContent=link})});</script>`
  });
  return {
    body,
    headers: {
      "content-security-policy": csp,
      "referrer-policy": "no-referrer",
      "cache-control": "no-store"
    }
  };
}
__name(openerPage, "openerPage");
async function writeNew(dir, slug, id, ext, text4) {
  const names = [`${slug}.${ext}`, `${slug}-${id}.${ext}`];
  for (let n = 2; n <= 9; n++) {
    names.push(`${slug}-${id}-${n}.${ext}`);
  }
  for (const name of names) {
    const file = path4.join(dir, name);
    try {
      await writeExclusive(file, text4);
      return file;
    } catch (error) {
      if (error.code !== "EEXIST") {
        throw error;
      }
    }
  }
  throw new Error(`every name for ${slug}.${ext} is taken in ${dir}`);
}
__name(writeNew, "writeNew");
function tildePath(file) {
  const home = homedir2();
  return file.startsWith(`${home}${path4.sep}`) ? `~/${path4.relative(home, file)}` : file;
}
__name(tildePath, "tildePath");
function presetHelp() {
  return Object.entries(PERMISSION_PRESETS).map(([name, preset]) => `${name} (${preset.description})`).join("; ");
}
__name(presetHelp, "presetHelp");
async function githubReason(response) {
  try {
    const body = await response.json();
    return typeof body.message === "string" && body.message.trim() !== "" ? `: ${body.message.trim().slice(0, 200)}` : "";
  } catch {
    return "";
  }
}
__name(githubReason, "githubReason");

// extensions/github/app-existing.ts
import { randomBytes as randomBytes3 } from "node:crypto";
import { readFile as readFile7, rm as rm3 } from "node:fs/promises";
var SLUG2 = /^[a-z0-9][a-z0-9-]{0,99}$/;
var ORG2 = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
var APP_ID2 = /^[1-9][0-9]{0,15}$/;
var MAX_REF = 300;
var TIMEOUT_MS4 = 15e3;
function parseAppRef(text4) {
  const value2 = text4.trim();
  if (value2 === "") {
    return "give the App's name, a link to it, or its ID";
  }
  if (value2.length > MAX_REF) {
    return "that is too long for an App's name or link";
  }
  if (/^[0-9]+$/.test(value2)) {
    const id = Number(value2);
    return APP_ID2.test(value2) && Number.isSafeInteger(id) ? { kind: "id", id } : "that isn't an App's ID";
  }
  if (value2.includes("/") || /^[a-z][a-z0-9+.-]*:/i.test(value2)) {
    return slugOfLink(value2);
  }
  const slug = value2.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!SLUG2.test(slug) || /[^\x20-\x7e]/.test(value2)) {
    return "that isn't a GitHub App's name: give a link to it (github.com/apps/<name>), or its ID";
  }
  return { kind: "slug", slug };
}
__name(parseAppRef, "parseAppRef");
function slugOfLink(value2) {
  const wrong = "that isn't a link to a GitHub App (github.com/apps/<name>, or its settings page on github.com)";
  if (/\s/.test(value2)) {
    return wrong;
  }
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value2) ? value2 : `https://${value2}`);
  } catch {
    return wrong;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" && url.protocol !== "http:" || host !== "github.com" && host !== "www.github.com" || url.port !== "" || url.username !== "" || url.password !== "") {
    return wrong;
  }
  let parts;
  try {
    parts = url.pathname.split("/").filter((part) => part !== "").map((part) => decodeURIComponent(part));
  } catch {
    return wrong;
  }
  let slug;
  if (parts[0] === "apps") {
    slug = parts[1];
  } else if (parts[0] === "settings" && parts[1] === "apps") {
    slug = parts[2];
  } else if (parts[0] === "organizations" && ORG2.test(parts[1] ?? "") && parts[2] === "settings" && parts[3] === "apps") {
    slug = parts[4];
  }
  const lower = slug?.toLowerCase();
  return lower !== void 0 && SLUG2.test(lower) ? { kind: "slug", slug: lower } : wrong;
}
__name(slugOfLink, "slugOfLink");
async function lookupPublicApp(slug, fetchFn) {
  if (!SLUG2.test(slug)) {
    throw new CreateRefusal("that isn't a GitHub App's name");
  }
  let response;
  try {
    response = await fetchFn(new URL(`/apps/${encodeURIComponent(slug)}`, GITHUB_API2), {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS4),
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "teleclaude"
      }
    });
  } catch (error) {
    throw new CreateRefusal(`GitHub couldn't be reached: ${error.name}`);
  }
  if (response.status === 404) {
    throw new CreateRefusal(
      `GitHub shows no App ${slug}: a private App isn't found by its name, so give its ID (on the App's page on GitHub, under About)`
    );
  }
  if (!response.ok) {
    throw new CreateRefusal(`GitHub answered ${response.status} for the App ${slug}`);
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new CreateRefusal("GitHub's answer wasn't JSON");
  }
  const id = body?.id;
  const found = body?.slug;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || typeof found !== "string" || !SLUG2.test(found)) {
    throw new CreateRefusal("GitHub's answer had no App in it");
  }
  const owner = body.owner?.login;
  return {
    id,
    slug: found,
    name: typeof body.name === "string" && body.name.trim() !== "" ? body.name.trim() : found,
    ...typeof owner === "string" && ORG2.test(owner) && { owner }
  };
}
__name(lookupPublicApp, "lookupPublicApp");
function describeTarget(target) {
  if (target.slug === void 0) {
    return `the GitHub App with ID ${target.id}`;
  }
  const name = target.name ?? target.slug;
  return `${name} (${name === target.slug ? "" : `${target.slug}, `}ID ${target.id})${target.owner === void 0 ? "" : ` by ${target.owner}`}`;
}
__name(describeTarget, "describeTarget");
var USE_PRESS = "u:";
var ExistingApps = class {
  static {
    __name(this, "ExistingApps");
  }
  #deps;
  /** Confirmations asked of the owner in Telegram, by id (in memory: a restart drops them). */
  #asked = /* @__PURE__ */ new Map();
  constructor(deps) {
    this.#deps = deps;
  }
  /**
   * The App the owner named, as GitHub shows it (an ID is taken as it is:
   * GitHub shows a private App only to its key). Throws a CreateRefusal
   * saying why it can't be used.
   */
  async resolve(text4) {
    const ref = parseAppRef(text4);
    if (typeof ref === "string") {
      throw new CreateRefusal(ref);
    }
    const target = ref.kind === "id" ? { id: ref.id } : await lookupPublicApp(ref.slug, this.#fetch);
    const problem = await this.#deps.creator.existingProblem(target.slug);
    if (problem !== void 0) {
      throw new CreateRefusal(problem);
    }
    return target;
  }
  get #fetch() {
    return this.#deps.fetch ?? fetch;
  }
  /**
   * Asks the owner in Telegram to confirm the App (a session's request, or
   * the CLI's); their "Use it" sends the key's link. Says what was asked.
   */
  async confirm(target) {
    const id = randomBytes3(6).toString("base64url");
    this.#asked.set(id, target);
    const { callback, url } = this.#deps.buttons;
    try {
      await this.#deps.owner.send(
        [
          `Use ${describeTarget(target)} as one of the bot's GitHub Apps?`,
          target.slug === void 0 ? "GitHub shows a private App only to its key: the key you give is checked to be this App's." : "",
          "Then I send you a one-time private link to pick its private key file on (generate one on the App's page on GitHub, under Private keys). It never goes through Telegram."
        ].filter((line) => line !== "").join("\n"),
        [
          [callback("\u2705 Use it", `${USE_PRESS}${id}:y`), callback("\u2716\uFE0F No", `${USE_PRESS}${id}:n`)],
          ...target.slug === void 0 ? [] : [[url("Its page on GitHub", `https://github.com/apps/${target.slug}`)]]
        ]
      );
    } catch (error) {
      this.#asked.delete(id);
      throw error;
    }
    return `Asked the owner in Telegram to confirm ${describeTarget(target)}; once they do, they get a one-time private link for its private key, and the bot adds the App and tells them how it went. The key never reaches you.`;
  }
  /** A press of the confirmation's buttons (`u:<id>:y|n`). */
  async press(press) {
    if (press.user.id !== this.#deps.owner.id) {
      return { toast: "Only the bot's owner adds its GitHub Apps.", alert: true };
    }
    const match = /^u:([A-Za-z0-9_-]{1,16}):([yn])$/.exec(press.data);
    const target = match === null ? void 0 : this.#asked.get(match[1]);
    if (match === null || target === void 0) {
      return { toast: "This question is too old: ask again.", alert: true, edit: {} };
    }
    this.#asked.delete(match[1]);
    const what = describeTarget(target);
    if (match[2] === "n") {
      return { toast: "Not used.", edit: { text: `Not using ${what}.` } };
    }
    try {
      await this.sendLink(target, {
        chatId: press.chatId,
        ...press.threadId !== void 0 && { threadId: press.threadId }
      });
    } catch (error) {
      return {
        toast: `No link: ${error.message}`.slice(0, 190),
        alert: true,
        edit: { text: `Using ${what}: no link (${error.message}).` }
      };
    }
    return {
      toast: "The link is on its way.",
      edit: { text: `Using ${what}: the link for its private key is below.` }
    };
  }
  /** Sends the owner the link for the App's key; says where it went. */
  async sendLink(target, ask = {}) {
    const problem = await this.#deps.creator.existingProblem(target.slug);
    if (problem !== void 0) {
      throw new CreateRefusal(problem);
    }
    const what = describeTarget(target);
    const page2 = target.slug === void 0 ? "the App's page" : `https://github.com/apps/${target.slug}`;
    const sent = await this.#deps.secretLink(
      {
        label: `GitHub App ${target.slug ?? target.id}: private key`.slice(0, 100),
        // Its own name each time: read and removed as soon as it comes.
        target: `github-app-key-${randomBytes3(6).toString("hex")}`,
        text: `The private key of ${what}: on its settings page on GitHub (${page2}, then App settings), under Private keys, generate a private key: a .pem file downloads. Tap the button and pick that file on the private page. It goes to the bot's machine only, never through Telegram; the bot checks with GitHub that it is this App's key, saves it, adds the App to its config and uses it at once. The link works once.`,
        ...ask.chatId !== void 0 && { chatId: ask.chatId },
        ...ask.threadId !== void 0 && { threadId: ask.threadId }
      },
      (file) => this.#received(file, target)
    );
    this.#deps.log.info("github.app_use.link_sent", "a key link for an existing App was sent", {
      app_id: target.id,
      ...target.slug !== void 0 && { app: target.slug }
    });
    return sent.summary;
  }
  /** The key's file came: read, removed at once, checked and used; the owner hears how it went. */
  async #received(file, target) {
    let pem;
    let readError;
    try {
      const bytes = await readFile7(file);
      pem = bytes.toString("utf8");
      bytes.fill(0);
    } catch (error) {
      readError = error.code ?? error.message;
    } finally {
      await rm3(file, { force: true }).catch((error) => {
        this.#deps.log.warn("github.app_use.not_removed", "a key's file couldn't be removed", {
          error: error.code ?? error.message
        });
      });
    }
    const what = describeTarget(target);
    if (pem === void 0) {
      await this.#tell(`The key for ${what} came, but couldn't be read (${readError}).`);
      return;
    }
    let used;
    try {
      used = await this.#deps.creator.useExisting(pem, {
        id: target.id,
        ...target.slug !== void 0 && { slug: target.slug }
      });
    } catch (error) {
      const why = error.message;
      this.#deps.log.warn("github.app_use.refused", "an existing App's key wasn't taken", {
        app_id: target.id,
        error: why
      });
      await this.#tell(
        `The key for ${what} wasn't taken: ${why}. It was deleted from the bot's machine; nothing was added. Start again with the right key (or App).`
      );
      return;
    }
    await this.#tell(used.lines.join("\n"));
  }
  async #tell(text4) {
    try {
      await this.#deps.owner.send(text4);
    } catch (error) {
      this.#deps.log.warn("github.app_use.not_told", "couldn't tell the owner", {
        error: error.message
      });
    }
  }
};
function registerExistingApp(sdk, existing) {
  sdk.tools.register({
    name: "app_use",
    owner: true,
    description: "Use a GitHub App that already exists as one of the bot's (the owner's own sessions only). `app` is its name, a link to it (github.com/apps/<name>, or its settings page) or its numeric ID (for a private App). The bot looks it up on GitHub, asks the owner in Telegram to confirm, then sends them a one-time private link to pick the App's private key file on; it checks the key with GitHub, saves it, adds the App to extensions.github.apps and reloads, so the bot uses it at once. No key reaches you: you get only what was asked.",
    inputSchema: {
      type: "object",
      properties: {
        app: {
          type: "string",
          description: "The App's name, a link to it on github.com, or its numeric ID."
        }
      },
      required: ["app"]
    },
    handle: /* @__PURE__ */ __name(async (input) => {
      const value2 = input ?? {};
      const unknown = Object.keys(value2).filter((key) => key !== "app");
      if (unknown.length > 0) {
        return { text: `unknown field(s) ${unknown.join(", ")}`, error: true };
      }
      if (typeof value2.app !== "string") {
        return { text: "app names the App (its name, a link to it, or its ID)", error: true };
      }
      try {
        const target = await existing.resolve(value2.app);
        const text4 = await existing.confirm(target);
        return { text: text4, data: { ...target } };
      } catch (error) {
        return { text: error.message, error: true };
      }
    }, "handle")
  });
  sdk.skills.add(
    '`github_app_use` adds a GitHub App that already exists to the bot (the owner\'s own sessions only): give its name, a link to it or its numeric ID. The owner confirms it in Telegram and gets a one-time private link to pick its private key file on; the bot checks the key with GitHub, saves it, adds the App to `extensions.github.apps` and uses it at once. Never ask for a key in the chat. The owner can also choose "Use an existing App" in `/github_app`, or run `teleclaude github-app use <name|link|id>` in a shell.'
  );
}
__name(registerExistingApp, "registerExistingApp");

// extensions/github/app-name.ts
import { access } from "node:fs/promises";
import path5 from "node:path";
var APP_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
var TIMEOUT_MS5 = 1e4;
function nameFormProblem(name) {
  if (name.length === 0) {
    return "Name the App.";
  }
  if (name.length > MAX_APP_NAME) {
    return `${name.length} characters: GitHub takes at most ${MAX_APP_NAME}.`;
  }
  if (!APP_SLUG.test(name)) {
    return "Lower-case letters, digits and single dashes between them (GitHub would change anything else).";
  }
  return void 0;
}
__name(nameFormProblem, "nameFormProblem");
async function checkAppName(name, owner, deps) {
  const problem = nameFormProblem(name);
  if (problem !== void 0) {
    return { status: "taken", reason: problem };
  }
  const local = await checkLocally(name, deps);
  if (local !== void 0) {
    return local;
  }
  return checkOnGithub(name, owner, deps);
}
__name(checkAppName, "checkAppName");
async function checkLocally(name, deps) {
  let configured;
  try {
    configured = await deps.configured();
  } catch (error) {
    return {
      status: "unknown",
      reason: `the config couldn't be read: ${error.message}`
    };
  }
  if (configured.includes(name)) {
    return { status: "taken", reason: `The bot already has a GitHub App named ${name}.` };
  }
  const key = path5.join(deps.keyDir, `${name}.pem`);
  const exists = await access(key).then(
    () => true,
    () => false
  );
  if (exists) {
    return { status: "taken", reason: `There is a key file ${key} already.` };
  }
  return void 0;
}
__name(checkLocally, "checkLocally");
async function checkOnGithub(name, owner, deps) {
  const get = deps.fetch ?? fetch;
  let token;
  try {
    token = await deps.token?.();
  } catch {
    token = void 0;
  }
  const ask = /* @__PURE__ */ __name(async (apiPath) => {
    const response = await get(new URL(apiPath, GITHUB_API2), {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS5),
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "teleclaude",
        ...token !== void 0 && { authorization: `Bearer ${token}` }
      }
    });
    if (!response.ok) {
      return { status: response.status };
    }
    return { status: response.status, body: await response.json().catch(() => void 0) };
  }, "ask");
  try {
    const app = await ask(`/apps/${encodeURIComponent(name)}`);
    if (app.status === 200) {
      return { status: "taken", reason: `A GitHub App named ${name} exists on GitHub.` };
    }
    if (app.status !== 404) {
      return { status: "unknown", reason: `GitHub answered ${app.status}` };
    }
    const user = await ask(`/users/${encodeURIComponent(name)}`);
    if (user.status === 200) {
      const login = user.body?.login;
      if (typeof login === "string" && login.toLowerCase() === owner?.toLowerCase()) {
        return { status: "free" };
      }
      return {
        status: "taken",
        reason: `${name} is a GitHub account's name: GitHub takes it only for that account's own App.`
      };
    }
    if (user.status !== 404) {
      return { status: "unknown", reason: `GitHub answered ${user.status}` };
    }
    return { status: "free" };
  } catch (error) {
    return { status: "unknown", reason: `GitHub couldn't be reached (${error.name})` };
  }
}
__name(checkOnGithub, "checkOnGithub");
function slugOf(text4) {
  return text4.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, MAX_APP_NAME).replace(/-+$/, "");
}
__name(slugOf, "slugOf");
function suggestNames(bot, target, taken, count = 3) {
  const base = slugOf(bot) || "teleclaude";
  const parts = target.role === void 0 ? [base, "sessions"] : [base, slugOf(target.role)];
  const first = fitName(parts.filter((part) => part !== "").join("-"));
  const candidates = [first, fitName(`${first}-app`), fitName(`${first}-bot`)];
  for (let n = 2; candidates.length < count + taken.length + 3 && n < 20; n++) {
    candidates.push(fitName(`${first}-${n}`));
  }
  const seen = /* @__PURE__ */ new Set();
  return candidates.filter((name) => {
    if (seen.has(name) || taken.includes(name) || nameFormProblem(name) !== void 0) {
      return false;
    }
    seen.add(name);
    return true;
  }).slice(0, count);
}
__name(suggestNames, "suggestNames");
function fitName(name) {
  if (name.length <= MAX_APP_NAME) {
    return name;
  }
  const dash = name.lastIndexOf("-");
  const suffix = dash > 0 && name.length - dash <= 6 ? name.slice(dash) : "";
  return `${name.slice(0, MAX_APP_NAME - suffix.length).replace(/-+$/, "")}${suffix}`;
}
__name(fitName, "fitName");

// extensions/github/app-form.ts
var MODE_LABELS = {
  exposed: {
    button: "Through the bot",
    label: "through the bot",
    about: "the bot opens GitHub's page for you; GitHub sends the new App back to the bot's public URL, and the bot saves its key itself."
  },
  local: {
    button: "Browser on its machine",
    label: "in a browser on the bot's machine",
    about: "for when you sit at the machine the bot runs on: a browser there opens GitHub's page, and GitHub comes back to it."
  },
  manual: {
    button: "By hand",
    label: "by hand",
    about: "the bot gives you a form file; you create the App on GitHub with it and send the bot the App's key file."
  }
};
var ROLE_NAME2 = /^[a-z][a-z0-9-]{0,31}$/;
var head = /* @__PURE__ */ __name((title) => `\u{1F419} <b>${title}</b>`, "head");
var code = /* @__PURE__ */ __name((text4) => `<code>${escapeHtml(text4)}</code>`, "code");
var PRESETS = Object.keys(PERMISSION_PRESETS);
function targetLabel(state, target = state.target) {
  if (target.kind === "bot") {
    return "the bot";
  }
  return `the role ${escapeHtml(target.role)}${target.create === true ? " (new)" : ""}`;
}
__name(targetLabel, "targetLabel");
function defaultRepos(setup, _target) {
  return [...setup.repos];
}
__name(defaultRepos, "defaultRepos");
function configuredRepos(setup) {
  return [...setup.repos];
}
__name(configuredRepos, "configuredRepos");
function suggestionsFor(deps, state) {
  const target = state.target;
  return suggestNames(
    deps.bot,
    target.kind === "role" ? { role: target.role } : {},
    state.setup.apps
  );
}
__name(suggestionsFor, "suggestionsFor");
function expectedAccount(state) {
  return state.owner.kind === "org" ? state.owner.org : state.login;
}
__name(expectedAccount, "expectedAccount");
function signedInAs(state) {
  if (state.owner.kind === "org") {
    return `GitHub will ask you to be signed in as an admin of ${code(state.owner.org)}.`;
  }
  return state.login === void 0 ? "GitHub will ask you to be signed in as the account that will own the App (your own)." : `GitHub will ask you to be signed in as ${code(state.login)}.`;
}
__name(signedInAs, "signedInAs");
function resolveFor(setup, spec) {
  const role = spec.role.trim();
  if (role === "generic") {
    return "generic means no role: pick a role, or the bot";
  }
  if (!ROLE_NAME2.test(role)) {
    return `${role.slice(0, 40)} isn't a role's name (lower-case letters, digits and dashes, from a letter, up to 32)`;
  }
  const defined = role === "front-desk" || setup.roles.some((entry) => entry.name === role);
  return { kind: "role", role, ...!defined && { create: true } };
}
__name(resolveFor, "resolveFor");
function parseAppCommand(args) {
  const words = args.trim().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) {
    return void 0;
  }
  const prefill = { notes: [] };
  const [first, ...rest] = words;
  const all = first?.includes(":") ? words : rest;
  if (first !== void 0 && !first.includes(":")) {
    prefill.name = first;
  }
  const presets = [];
  const repos2 = [];
  for (const word of all) {
    const colon = word.indexOf(":");
    const key = colon === -1 ? "" : word.slice(0, colon);
    const value2 = word.slice(colon + 1);
    const shown = word.slice(0, 60);
    if (colon === -1) {
      if (PRESETS.includes(word)) {
        presets.push(word);
      } else {
        prefill.notes.push(`${shown} isn't a purpose (${PRESETS.join(", ")}).`);
      }
    } else if (key === "org") {
      if (/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(value2)) {
        prefill.org = value2;
      } else {
        prefill.notes.push(`${shown}: not an organization's login.`);
      }
    } else if (key === "mode") {
      if (APP_MODES.includes(value2)) {
        prefill.mode = value2;
      } else {
        prefill.notes.push(`mode is one of ${APP_MODES.join(", ")}.`);
      }
    } else if (key === "apps") {
      prefill.signInApps = value2.split(",").filter((id) => id !== "");
    } else if (key === "for") {
      if (!ROLE_NAME2.test(value2) || value2 === "generic") {
        prefill.notes.push(`${shown}: for:<role>, a role's name (an existing one or a new one).`);
      } else {
        prefill.for = { role: value2 };
      }
    } else if (key === "use") {
      prefill.use = value2;
    } else if (key === "repo") {
      if (GITHUB_REPO.test(value2)) {
        repos2.push(value2.toLowerCase());
      } else {
        prefill.notes.push(`${shown}: a repository is owner/name.`);
      }
    } else {
      prefill.notes.push(`Unknown ${key.slice(0, 20)}: (org:, mode:, apps:, for:, repo:, use:).`);
    }
  }
  if (presets.length > 0) {
    prefill.presets = [...new Set(presets)];
  }
  if (repos2.length > 0) {
    prefill.repos = [...new Set(repos2)];
  }
  return prefill;
}
__name(parseAppCommand, "parseAppCommand");
function appForm(deps) {
  const check2 = /* @__PURE__ */ __name(async (state, name) => {
    const result = await deps.checkName(name, expectedAccount(state));
    state.name = name;
    state.nameState = result;
    return result;
  }, "check");
  const retarget = /* @__PURE__ */ __name(async (state, target) => {
    state.target = target;
    state.repos = defaultRepos(state.setup, target);
    state.remove = [];
    if (state.nameGiven !== true) {
      const name = suggestionsFor(deps, state)[0];
      if (name !== void 0) {
        await check2(state, name);
      }
    }
  }, "retarget");
  const typedName = {
    ask: "The App's name: lower-case letters, digits and single dashes, up to 34 (GitHub's limit). It must be free on GitHub.",
    placeholder: "my-bot-sessions",
    take: /* @__PURE__ */ __name(async (text4, ctx) => {
      const name = text4.trim();
      const problem = nameFormProblem(name);
      if (problem !== void 0) {
        return problem;
      }
      const result = await check2(ctx.state, name);
      if (result.status === "taken") {
        return `${result.reason} Pick another.`;
      }
      ctx.state.nameGiven = true;
      if (result.status === "unknown") {
        ctx.note(
          `Couldn't check ${name} on GitHub (${result.reason}): it may still be taken there.`
        );
      }
      return void 0;
    }, "take")
  };
  const typedLogin = {
    ask: "Your GitHub login: the account that will own the App, as GitHub will expect you to be signed in.",
    placeholder: "octocat",
    take: /* @__PURE__ */ __name((text4, ctx) => {
      const login = text4.trim();
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(login)) {
        return "That isn't a GitHub login.";
      }
      ctx.state.login = login;
      ctx.state.owner = { kind: "me" };
      return void 0;
    }, "take")
  };
  const typedOrg = {
    ask: "The organization that will own the App (its login). You must be an admin of it.",
    placeholder: "my-org",
    take: /* @__PURE__ */ __name(async (text4, ctx) => {
      const org = text4.trim();
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(org)) {
        return "That isn't an organization's login.";
      }
      if (await deps.isOrganization(org) === false) {
        return `${org} is a user's account, not an organization.`;
      }
      ctx.state.owner = { kind: "org", org };
      return void 0;
    }, "take")
  };
  const typedRepo = {
    ask: "A repository to install the App on: owner/name.",
    placeholder: "owner/name",
    take: /* @__PURE__ */ __name((text4, ctx) => {
      const repo = text4.trim().toLowerCase();
      if (!GITHUB_REPO.test(repo)) {
        return "A repository is owner/name.";
      }
      const state = ctx.state;
      state.typedRepos = [.../* @__PURE__ */ new Set([...state.typedRepos, repo])];
      state.repos = [.../* @__PURE__ */ new Set([...state.repos, repo])];
      state.remove = state.remove.filter((entry) => entry !== repo);
      return void 0;
    }, "take")
  };
  const typedRole = {
    ask: "A role's name: lower-case letters, digits and dashes, from a letter (up to 32). A role the bot doesn't define yet is added to roles: with dispatch: first-available.",
    placeholder: "role",
    take: /* @__PURE__ */ __name(async (text4, ctx) => {
      const resolved = resolveFor(ctx.state.setup, { role: text4.trim() });
      if (typeof resolved === "string") {
        return resolved;
      }
      await retarget(ctx.state, resolved);
      ctx.home();
      return void 0;
    }, "take")
  };
  const typedExisting = {
    ask: "The existing App: its name, a link to it (`github.com/apps/...`, or its settings page) or its numeric ID (on the App's page, under About; for a private App).",
    placeholder: "github.com/apps/my-app",
    stay: true,
    take: /* @__PURE__ */ __name(async (text4, ctx) => {
      const existing = deps.existing;
      if (existing === void 0) {
        return "This bot can't use an existing App from here.";
      }
      try {
        ctx.state.existing = await existing.resolve(text4);
      } catch (error) {
        return error.message;
      }
      return void 0;
    }, "take")
  };
  const nameLine = /* @__PURE__ */ __name((state) => {
    const name = state.name === void 0 ? "<i>not set</i>" : code(state.name);
    const status = state.nameState;
    const mark = status === void 0 || state.name === void 0 ? "" : status.status === "free" ? " \u2705" : status.status === "unknown" ? ` \u26A0\uFE0F couldn't check on GitHub (${escapeHtml(status.reason)})` : status.status === "late" ? ` \u274C taken on GitHub (${escapeHtml(status.reason)})` : ` \u274C ${escapeHtml(status.reason)}`;
    return `\u{1F4DB} <b>Name</b>: ${name}${mark}`;
  }, "nameLine");
  const fields = /* @__PURE__ */ __name((state) => {
    const signIn = state.presets.includes("sign-in");
    const owner = state.owner.kind === "org" ? `the organization ${code(state.owner.org)}` : state.login === void 0 ? "your account" : `your account, ${code(state.login)}`;
    const repos2 = state.repos.length === 0 ? "<i>none</i>" : state.repos.map((repo) => code(repo)).join(", ");
    const removed = state.remove.length === 0 ? "" : ` (removing from the config: ${state.remove.map((repo) => code(repo)).join(", ")})`;
    const modeProblem = deps.creator.modeProblem(state.mode);
    return [
      { button: "\u{1F4DB} Name", line: nameLine(state), open: { id: "name" } },
      {
        button: state.owner.kind === "org" ? `\u{1F464} Owner: ${state.owner.org}` : "\u{1F464} Owner: you",
        line: `\u{1F464} <b>Owner</b>: ${owner}${state.owner.kind === "org" ? "" : " <i>(or an organization you administer)</i>"}`,
        open: /* @__PURE__ */ __name((ctx) => openOwner(ctx), "open")
      },
      {
        button: "\u{1F3AF} Purpose",
        line: `\u{1F3AF} <b>Purpose</b>: ${state.presets.join(", ")}`,
        open: { id: "purpose" }
      },
      { button: "\u{1F4E6} For", line: `\u{1F4E6} <b>For</b>: ${targetLabel(state)}`, open: { id: "for" } },
      {
        button: "\u{1F4DA} Repositories",
        line: `\u{1F4DA} <b>Repositories</b>: ${repos2}${removed}`,
        open: { id: "repos" }
      },
      {
        button: "\u{1F514} Webhook",
        line: `\u{1F514} <b>Webhook</b>: ${state.webhook ? "on (the bot's public URL)" : "off"}`,
        ...deps.creator.hasPublicUrl ? {
          open: /* @__PURE__ */ __name((ctx) => {
            ctx.state.webhook = !ctx.state.webhook;
          }, "open")
        } : {
          locked: "Off: the bot's listener has no public URL (webhooks: and apps.public-url)."
        }
      },
      ...signIn ? [
        {
          button: "\u{1F511} Sign-in apps",
          line: `\u{1F511} <b>Sign-in apps</b>: ${state.signInApps.length === 0 ? "<i>none</i>" : state.signInApps.map((id) => code(id)).join(", ")}`,
          open: { id: "apps" }
        }
      ] : [],
      {
        button: "\u{1F6E0} How to create",
        line: `\u{1F6E0} <b>How to create</b>: ${MODE_LABELS[state.mode].label}${modeProblem === void 0 ? "" : ` \u26A0\uFE0F ${escapeHtml(modeProblem)}`}`,
        open: { id: "mode" }
      }
    ];
  }, "fields");
  const openOwner = /* @__PURE__ */ __name(async (ctx) => {
    const state = ctx.state;
    const fromRepos = [...state.setup.repos, ...state.setup.sandboxRepos].map(
      (repo) => repo.split("/")[0]
    );
    let signedIn = [];
    try {
      signedIn = await deps.ownerOrgs();
    } catch {
      signedIn = [];
    }
    const login = state.login?.toLowerCase();
    const candidates = [...new Set([...signedIn, ...fromRepos].map((name) => name.toLowerCase()))].filter((name) => name !== login).slice(0, 12);
    const kinds = await Promise.all(
      candidates.map(async (name) => ({ name, org: await deps.isOrganization(name) }))
    );
    ctx.open({ id: "owner", data: kinds });
  }, "openOwner");
  const views = {
    name: /* @__PURE__ */ __name((ctx) => {
      const state = ctx.state;
      const suggestions = suggestionsFor(deps, state).filter((name) => name !== state.name);
      return {
        html: [
          `${head("The App's name")}`,
          "",
          nameLine(state),
          "",
          "A GitHub App's name is unique on GitHub. Pick one, or type your own: it is checked before you leave Telegram."
        ].join("\n"),
        rows: [
          ...suggestions.map((name) => [
            {
              text: name,
              run: /* @__PURE__ */ __name(async (c) => {
                const result = await check2(c.state, name);
                c.state.nameGiven = true;
                if (result.status === "taken") {
                  c.note(result.reason);
                  return;
                }
                c.home();
              }, "run")
            }
          ]),
          [{ text: "\u270D\uFE0F Type a name", run: /* @__PURE__ */ __name((c) => c.ask(typedName), "run") }]
        ]
      };
    }, "name"),
    owner: /* @__PURE__ */ __name((ctx) => {
      const state = ctx.state;
      const kinds = ctx.view.data ?? [];
      const me = state.login === void 0 ? "\u{1F464} Your account" : `\u{1F464} ${state.login} (you)`;
      const orgs = kinds.map((kind) => ({
        text: `\u{1F3E2} ${kind.name}`,
        ...kind.org === false ? {
          locked: `${kind.name} is a user's account: an App is made for your own account or an organization you administer.`
        } : {
          run: /* @__PURE__ */ __name((c) => {
            c.state.owner = { kind: "org", org: kind.name };
            c.home();
          }, "run")
        }
      }));
      return {
        html: [
          head("Who owns the App"),
          "",
          "Your own account, or an organization you administer. GitHub's page must be signed in as that account (or an admin of it).",
          "",
          "An organization that isn't listed: press \u270D\uFE0F Organization and type its login.",
          ...state.login === void 0 ? [
            "",
            "Your GitHub login isn't known (you haven't signed in to GitHub through the bot): type it, so the form can tell you which account GitHub expects."
          ] : []
        ].join("\n"),
        rows: [
          [
            {
              text: me,
              run: /* @__PURE__ */ __name((c) => {
                c.state.owner = { kind: "me" };
                c.home();
              }, "run")
            },
            { text: "\u270D\uFE0F Organization", run: /* @__PURE__ */ __name((c) => c.ask(typedOrg), "run") }
          ],
          ...pagedRows(orgs, []),
          [{ text: "\u270D\uFE0F My login", run: /* @__PURE__ */ __name((c) => c.ask(typedLogin), "run") }]
        ]
      };
    }, "owner"),
    purpose: /* @__PURE__ */ __name((ctx) => {
      const state = ctx.state;
      return {
        html: [
          head("What the App is for"),
          "",
          ...PRESETS.map(
            (name) => `${state.presets.includes(name) ? "\u2611\uFE0F" : "\u2B1C\uFE0F"} <b>${name}</b>: ${escapeHtml(PERMISSION_PRESETS[name]?.description ?? "")}`
          ),
          "",
          "At least one. Sandboxes use sessions, like any session."
        ].join("\n"),
        rows: [
          PRESETS.map((name) => ({
            text: `${state.presets.includes(name) ? "\u2611\uFE0F" : "\u2B1C\uFE0F"} ${name}`,
            run: /* @__PURE__ */ __name((c) => {
              const presets = c.state.presets;
              if (presets.includes(name)) {
                if (presets.length === 1) {
                  c.note("At least one purpose.");
                  return;
                }
                c.state.presets = presets.filter((preset) => preset !== name);
              } else {
                c.state.presets = PRESETS.filter(
                  (preset) => preset === name || presets.includes(preset)
                );
              }
            }, "run")
          }))
        ]
      };
    }, "purpose"),
    for: /* @__PURE__ */ __name((ctx) => {
      const state = ctx.state;
      const defined = [
        ...new Map(
          [{ name: "front-desk" }, ...state.setup.roles].map((role) => [role.name, role])
        ).values()
      ];
      const choices = [
        { label: "\u{1F916} The bot (no role)", target: { kind: "bot" } },
        ...defined.map(
          (role) => ({
            label: `\u{1F3AD} ${role.name}${role.githubApp === void 0 ? "" : ` (now ${role.githubApp})`}`,
            target: { kind: "role", role: role.name }
          })
        ),
        ...state.target.kind === "role" && state.target.create === true ? [{ label: `\u{1F195} ${state.target.role}`, target: state.target }] : []
      ];
      const page2 = pageOf(choices, ctx.view.page ?? 0);
      const same = /* @__PURE__ */ __name((a, b) => a.kind === b.kind && (a.kind === "bot" || b.kind === "role" && a.role === b.role), "same");
      return {
        html: [
          head("Whom the App is for"),
          "",
          "The bot's sessions (no binding: the bot's default App where it is installed first), or a role: its github-app becomes this App, so every session holding the role acts as it on GitHub (sandbox sessions included, through the roles their profile and creator give them). A new role is added to roles: with dispatch: first-available."
        ].join("\n"),
        rows: [
          ...pagedRows(
            page2.items.map((choice) => ({
              text: `${same(choice.target, state.target) ? "\u2705 " : ""}${escapeHtml(choice.label)}`,
              run: /* @__PURE__ */ __name(async (c) => {
                await retarget(c.state, choice.target);
                c.home();
              }, "run")
            })),
            pager(
              page2.page,
              page2.pages,
              page2.page + 1 < page2.pages,
              (to, c) => c.replace({ id: "for", page: to })
            )
          ),
          [{ text: "\u270D\uFE0F New role", run: /* @__PURE__ */ __name((c) => c.ask(typedRole), "run") }]
        ]
      };
    }, "for"),
    repos: /* @__PURE__ */ __name((ctx) => {
      const state = ctx.state;
      const all = [
        .../* @__PURE__ */ new Set([
          ...state.repos,
          ...state.setup.repos,
          ...state.setup.sandboxRepos,
          ...state.typedRepos
        ])
      ].sort();
      const page2 = pageOf(all, ctx.view.page ?? 0);
      const configured = configuredRepos(state.setup);
      return {
        html: [
          head("Repositories"),
          "",
          "Where the sessions work: the App's install page has them ticked, and they're added to the bot's extensions.github.repos.",
          ...all.length === 0 ? ["", "<i>None configured: type one.</i>"] : []
        ].join("\n"),
        rows: [
          ...pagedRows(
            page2.items.map((repo) => ({
              text: `${state.repos.includes(repo) ? "\u2611\uFE0F" : "\u2B1C\uFE0F"} ${repo}`,
              run: /* @__PURE__ */ __name((c) => {
                const s = c.state;
                if (!s.repos.includes(repo)) {
                  s.repos = [...s.repos, repo];
                  s.remove = s.remove.filter((entry) => entry !== repo);
                  return;
                }
                if (configured.includes(repo)) {
                  c.open({ id: "remove", data: repo });
                  return;
                }
                s.repos = s.repos.filter((entry) => entry !== repo);
              }, "run")
            })),
            pager(
              page2.page,
              page2.pages,
              page2.page + 1 < page2.pages,
              (to, c) => c.replace({ id: "repos", page: to })
            )
          ),
          [{ text: "\u270D\uFE0F Type one", run: /* @__PURE__ */ __name((c) => c.ask(typedRepo), "run") }]
        ]
      };
    }, "repos"),
    remove: /* @__PURE__ */ __name((ctx) => {
      const repo = String(ctx.view.data ?? "");
      const where = "the bot's extensions.github.repos";
      const untick = /* @__PURE__ */ __name((removing) => (c) => {
        c.state.repos = c.state.repos.filter((entry) => entry !== repo);
        if (removing) {
          c.state.remove = [.../* @__PURE__ */ new Set([...c.state.remove, repo])];
        }
        c.back();
      }, "untick");
      return {
        html: [
          head("Untick a configured repository"),
          "",
          `${code(repo)} is in ${where}. Leave it out of this App only, or also remove it from the config when the App is written?`
        ].join("\n"),
        rows: [
          [{ text: "Only this App", run: untick(false) }],
          [{ text: "\u{1F5D1} Also from the config", run: untick(true) }]
        ]
      };
    }, "remove"),
    apps: /* @__PURE__ */ __name((ctx) => {
      const state = ctx.state;
      const apps = deps.miniApps();
      const page2 = pageOf(apps, ctx.view.page ?? 0);
      return {
        html: [
          head("Sign-in apps"),
          "",
          "The Mini Apps people sign in to GitHub through (their sign-in callbacks go into the App).",
          ...apps.length === 0 ? ["", "<i>The bot has no Mini Apps.</i>"] : []
        ].join("\n"),
        rows: pagedRows(
          page2.items.map((app) => ({
            text: `${state.signInApps.includes(app.id) ? "\u2611\uFE0F" : "\u2B1C\uFE0F"} ${app.title}`,
            run: /* @__PURE__ */ __name((c) => {
              const s = c.state;
              s.signInApps = s.signInApps.includes(app.id) ? s.signInApps.filter((id) => id !== app.id) : [...s.signInApps, app.id];
            }, "run")
          })),
          pager(
            page2.page,
            page2.pages,
            page2.page + 1 < page2.pages,
            (to, c) => c.replace({ id: "apps", page: to })
          )
        )
      };
    }, "apps"),
    mode: /* @__PURE__ */ __name((ctx) => ({
      html: [
        head("How to create the App"),
        "",
        ...APP_MODES.map((mode) => {
          const problem = deps.creator.modeProblem(mode);
          const { label, about } = MODE_LABELS[mode];
          return `<b>${escapeHtml(label)}</b>: ${escapeHtml(about)}${problem === void 0 ? "" : `
\u{1F512} <i>Not here: ${escapeHtml(problem)}.</i>`}`;
        })
      ].join("\n\n"),
      rows: [
        APP_MODES.map((mode) => {
          const problem = deps.creator.modeProblem(mode);
          return {
            text: `${ctx.state.mode === mode ? "\u2705 " : ""}${MODE_LABELS[mode].button}`,
            ...problem === void 0 ? {
              run: /* @__PURE__ */ __name((c) => {
                c.state.mode = mode;
                c.home();
              }, "run")
            } : { locked: `${MODE_LABELS[mode].label}: not here, ${problem}.` }
          };
        })
      ]
    }), "mode"),
    existing: /* @__PURE__ */ __name((ctx) => {
      const target = ctx.state.existing;
      const ask = {
        text: target === void 0 ? "\u270D\uFE0F Name, link or ID" : "\u270D\uFE0F Another App",
        run: /* @__PURE__ */ __name((c) => c.ask(typedExisting), "run")
      };
      return {
        html: [
          head("Use an existing GitHub App"),
          "",
          "An App you already have on GitHub, instead of a new one. Give its name, a link to it, or its ID (a private App is found only by its ID).",
          "",
          "Then I send you a one-time private link to pick its private key file on (generate one on the App's page on GitHub, under Private keys): never through Telegram. I check with GitHub that it is this App's key, save it beside the config and add the App, which the bot uses at once.",
          ...target === void 0 ? [] : ["", `Use <b>${escapeHtml(describeTarget(target))}</b>?`]
        ].join("\n"),
        rows: [
          ...target === void 0 ? [] : [
            [
              {
                text: "\u2705 Use it",
                run: /* @__PURE__ */ __name(async (c) => {
                  try {
                    await deps.existing?.sendLink(target);
                  } catch (error) {
                    c.note(error.message);
                    return;
                  }
                  c.finish(
                    [
                      head("GitHub App"),
                      "",
                      `Using ${escapeHtml(describeTarget(target))}: I sent you a one-time private link for its private key. Once it comes, I check it with GitHub, add the App and tell you how it went.`
                    ].join("\n")
                  );
                }, "run")
              }
            ]
          ],
          [ask]
        ]
      };
    }, "existing"),
    progress: /* @__PURE__ */ __name((ctx) => progressView(ctx), "progress")
  };
  const nameTaken = /* @__PURE__ */ __name((c, reason) => {
    const s = c.state;
    s.nameState = { status: "late", reason };
    s.nameGiven = false;
    delete s.flow;
    delete s.flowState;
    c.home();
    c.open({ id: "name" });
  }, "nameTaken");
  const progressView = /* @__PURE__ */ __name((ctx) => {
    const state = ctx.state;
    const flow = state.flow;
    const status = state.flowState;
    const name = code(state.name ?? "");
    const cancel = {
      text: "\u2716\uFE0F Cancel",
      run: /* @__PURE__ */ __name((c) => {
        if (flow !== void 0) {
          deps.creator.cancel(flow.flow);
        }
        c.finish(`${head("GitHub App")}

Cancelled: no App was created.`);
      }, "run")
    };
    const backToForm = {
      text: "\u21A9\uFE0F Back to the form",
      run: /* @__PURE__ */ __name((c) => {
        delete c.state.flow;
        delete c.state.flowState;
        c.home();
      }, "run")
    };
    if (flow === void 0 || status === void 0) {
      return { html: head("GitHub App"), rows: [], back: false };
    }
    switch (status.status) {
      case "waiting": {
        const until = status.expiresAt.slice(11, 16);
        const how = flow.mode === "exposed" ? "Open GitHub: it opens in your browser, where you're usually signed in. Or copy the link into another browser." : flow.mode === "local" ? `Open ${code(flow.link ?? flow.file ?? "")} in a browser on the bot's machine.` : "Follow the steps in the messages below: create the App from the form file, then send me its key.";
        const rows = [];
        if (flow.mode === "exposed" && flow.link !== void 0) {
          rows.push([
            {
              text: status.opened === true ? "\u{1F501} Open GitHub again" : "\u{1F310} Open GitHub",
              ...flow.openPage === void 0 ? { url: flow.link } : { webApp: flow.openPage }
            },
            { text: "\u{1F4CB} Copy the link", copy: flow.link }
          ]);
        }
        rows.push([
          {
            text: "\u{1F6AB} GitHub said the name is taken",
            run: /* @__PURE__ */ __name((c) => {
              deps.creator.cancel(flow.flow);
              nameTaken(c, "GitHub refused it");
            }, "run")
          }
        ]);
        rows.push([cancel]);
        return {
          html: [
            head(`Creating ${name}`),
            "",
            `\u23F3 Waiting for GitHub (${flow.mode} mode, until ${until} UTC).`,
            signedInAs(state),
            how,
            ...flow.mode === "exposed" ? [
              "",
              "If GitHub sent you to sign in and came back without the form, open GitHub again: this flow still waits."
            ] : []
          ].join("\n"),
          rows,
          back: false
        };
      }
      case "working":
        return {
          html: `${head(`Creating ${name}`)}

\u2699\uFE0F GitHub sent the App back: saving it\u2026`,
          rows: [],
          back: false
        };
      case "created": {
        const app = status.app;
        const needsRestart = restartNeeded(app);
        return {
          html: createdHtml(state, app),
          rows: [
            [
              { text: "\u{1F4E6} Install on GitHub", url: app.installLink },
              {
                text: "\u2705 Done",
                run: /* @__PURE__ */ __name(async (c) => {
                  try {
                    await deps.creator.checkInstallation(flow.flow);
                    delete c.state.installError;
                  } catch (error) {
                    c.state.installError = error.message;
                  }
                }, "run")
              }
            ],
            [
              ...needsRestart ? [
                {
                  text: "\u{1F504} Restart",
                  // The message says "Restarted ✓" once the switchboard is back (core's notice).
                  run: /* @__PURE__ */ __name((c) => c.restart(
                    `load the GitHub App ${state.name ?? ""}`,
                    [head(`Created ${name}`), "", ...app.lines.map((line) => escapeHtml(line))].join(
                      "\n"
                    ),
                    { app: state.name ?? "" }
                  ), "run")
                }
              ] : [],
              {
                text: "Close",
                run: /* @__PURE__ */ __name((c) => c.finish(
                  [head(`Created ${name}`), "", ...app.lines.map((line) => escapeHtml(line))].join("\n")
                ), "run")
              }
            ]
          ],
          back: false
        };
      }
      case "failed":
        return {
          html: `${head(`Creating ${name}`)}

\u274C ${escapeHtml(status.error)}

What is left is yours to do by hand, or go back to the form and try again.`,
          rows: [
            [backToForm],
            [
              {
                text: "Close",
                run: /* @__PURE__ */ __name((c) => c.finish(`${head("GitHub App")}

\u274C ${escapeHtml(status.error)}`), "run")
              }
            ]
          ],
          back: false
        };
      case "expired":
      case "cancelled":
        return {
          html: `${head(`Creating ${name}`)}

The flow ended without an App.`,
          rows: [[backToForm], [cancel]],
          back: false
        };
    }
  }, "progressView");
  return {
    name: "github_app",
    loading: `${head("Create a GitHub App")}

<i>Reading the bot's config\u2026</i>`,
    cancelled: `${head("GitHub App")}

Cancelled: no App was created.`,
    title: /* @__PURE__ */ __name((state) => [head("Create a GitHub App"), "", signedInAs(state)].join("\n"), "title"),
    fields,
    ...deps.existing !== void 0 && {
      extraRows: /* @__PURE__ */ __name(() => [
        [{ text: "\u{1F517} Use an existing App", run: /* @__PURE__ */ __name((c) => c.open({ id: "existing" }), "run") }]
      ], "extraRows")
    },
    missing: /* @__PURE__ */ __name((state) => {
      if (state.name === void 0) {
        return "Name the App.";
      }
      if (state.nameState?.status === "taken") {
        return state.nameState.reason;
      }
      if (state.nameState?.status === "late") {
        return "GitHub refused that name: pick another.";
      }
      return state.presets.length === 0 ? "Pick a purpose." : void 0;
    }, "missing"),
    view: /* @__PURE__ */ __name((ref, ctx) => {
      const draw = views[ref.id];
      return draw === void 0 ? { html: "?", rows: [] } : draw(ctx);
    }, "view"),
    action: {
      button: "\u{1F419} Create on GitHub",
      run: /* @__PURE__ */ __name(async (state, progress, live) => {
        const name = state.name;
        await progress(`${head(`Creating ${code(name)}`)}

<i>Checking the name\u2026</i>`);
        const checked = await check2(state, name);
        if (checked.status === "taken") {
          return { retry: checked.reason };
        }
        let started;
        try {
          started = await deps.creator.start(requestOf(state), {
            watch: watcher(live),
            replace: true
          });
        } catch (error) {
          if (error instanceof CreateRefusal) {
            return { retry: error.message };
          }
          throw error;
        }
        state.flow = started;
        state.flowState = {
          status: "waiting",
          mode: started.mode,
          expiresAt: started.expiresAt
        };
        return { view: { id: "progress" } };
      }, "run")
    },
    init: /* @__PURE__ */ __name(async (input) => {
      let setup;
      try {
        setup = await deps.setup();
      } catch (error) {
        return {
          refuse: `${head("GitHub App")}

The config couldn't be read: ${escapeHtml(error.message)}`
        };
      }
      if (setup === void 0) {
        return {
          refuse: `${head("GitHub App")}

This bot's section isn't in the config file (a managed bot): add an App by hand.`
        };
      }
      const prefill = input.prefill;
      const notes = [...prefill?.notes ?? []];
      const login = deps.ownerLogin();
      const state = {
        owner: prefill?.org === void 0 ? { kind: "me" } : { kind: "org", org: prefill.org },
        ...login !== void 0 && { login },
        presets: prefill?.presets ?? [DEFAULT_PRESET],
        target: { kind: "bot" },
        repos: [],
        remove: [],
        typedRepos: [],
        webhook: deps.creator.hasPublicUrl,
        signInApps: [],
        mode: deps.creator.modeFor(void 0),
        setup
      };
      if (prefill?.mode !== void 0) {
        const problem = deps.creator.modeProblem(prefill.mode);
        if (problem === void 0) {
          state.mode = prefill.mode;
        } else {
          notes.push(`${prefill.mode} ${problem}.`);
        }
      }
      if (prefill?.signInApps !== void 0) {
        const known2 = new Set(deps.miniApps().map((app) => app.id));
        const unknown = prefill.signInApps.filter((id) => !known2.has(id));
        if (unknown.length > 0) {
          notes.push(`The bot has no Mini App ${unknown.join(", ")}.`);
        }
        state.signInApps = prefill.signInApps.filter((id) => known2.has(id));
        if (!state.presets.includes("sign-in")) {
          notes.push("apps: are for the sign-in purpose: add it, or leave them out.");
        }
      }
      let target = { kind: "bot" };
      if (prefill?.for !== void 0) {
        const resolved = resolveFor(setup, prefill.for);
        if (typeof resolved === "string") {
          notes.push(`For: ${resolved}.`);
        } else {
          target = resolved;
        }
      }
      if (prefill?.name !== void 0) {
        state.nameGiven = true;
        state.name = prefill.name;
      }
      await retarget(state, target);
      if (prefill?.repos !== void 0) {
        state.repos = [...prefill.repos];
        state.typedRepos = [...prefill.repos];
      }
      if (prefill?.name !== void 0) {
        const checked = await check2(state, prefill.name);
        if (checked.status === "taken") {
          notes.push(checked.reason);
        } else if (checked.status === "unknown") {
          notes.push(
            `Couldn't check ${prefill.name} on GitHub (${checked.reason}): press Create if you're sure.`
          );
        }
      }
      if (prefill?.use !== void 0 && deps.existing !== void 0) {
        try {
          state.existing = await deps.existing.resolve(prefill.use);
        } catch (error) {
          notes.push(error.message);
        }
        return {
          state,
          view: { id: "existing" },
          ...notes.length > 0 && { note: notes.join("\n") }
        };
      }
      const clear = prefill?.name !== void 0 && state.nameState?.status === "free" && notes.length === 0;
      return {
        state,
        ...notes.length > 0 && { note: notes.join("\n") },
        ...clear && { act: true }
      };
    }, "init")
  };
}
__name(appForm, "appForm");
function requestOf(state) {
  const expected = expectedAccount(state);
  return {
    name: state.name,
    presets: state.presets,
    ...state.owner.kind === "org" && { org: state.owner.org },
    mode: state.mode,
    ...state.presets.includes("sign-in") && { signInApps: state.signInApps },
    ...expected !== void 0 && { expectedOwner: expected },
    webhook: state.webhook,
    binding: state.target,
    repos: state.repos,
    ...state.remove.length > 0 && { removeRepos: state.remove }
  };
}
__name(requestOf, "requestOf");
function restartNeeded(app) {
  return app.configWritten && app.loaded?.live !== true;
}
__name(restartNeeded, "restartNeeded");
function createdHtml(state, app) {
  const install = app.install;
  const installLines = install?.checks !== void 0 ? [
    "<b>Checks</b>",
    ...install.checks.map((check2) => `${check2.ok ? "\u2705" : "\u274C"} ${escapeHtml(check2.line)}`)
  ] : install === void 0 ? [
    app.repos.length === 0 ? "\u{1F4E6} Install it on the repositories its sessions work on, then press Done." : `\u{1F4E6} Install it: GitHub's page has ${app.unselected.length === app.repos.length ? "the account" : "the repositories"} picked${app.unselected.length > 0 && app.unselected.length < app.repos.length ? `; tick ${app.unselected.map((repo) => code(repo)).join(", ")} yourself` : app.unselected.length === app.repos.length ? `; tick ${app.unselected.map((repo) => code(repo)).join(", ")}` : ""}. Then press Done.`
  ] : [
    install.installations.length === 0 ? "\u{1F4E6} Not installed yet." : `\u2705 Installed on ${install.installations.map(
      (seen) => `${code(seen.account)} (${seen.repos === "all" ? "all its repositories" : seen.repos.map((repo) => code(repo)).join(", ") || "no repositories"})`
    ).join(", ")}.`,
    ...install.missing.length === 0 ? [] : [`Not on: ${install.missing.map((repo) => code(repo)).join(", ")}.`]
  ];
  return [
    head(`Created ${code(state.name ?? "")}`),
    "",
    ...app.lines.map((line) => escapeHtml(line)),
    "",
    ...installLines,
    ...state.installError === void 0 ? [] : [`\u26A0\uFE0F Couldn't check the installation: ${escapeHtml(state.installError)}`],
    ...restartNeeded(app) ? [
      "",
      `\u{1F504} Restart the switchboard to load it${app.loaded?.error !== void 0 ? ` (the config couldn't be reloaded: ${escapeHtml(app.loaded.error)})` : app.loaded !== void 0 && app.loaded.restart.length > 0 ? ` (${escapeHtml(app.loaded.restart.join("; "))})` : ""}.`
    ] : []
  ].join("\n");
}
__name(createdHtml, "createdHtml");
function createdComplete(state, app) {
  const install = app.install;
  return !restartNeeded(app) && state.installError === void 0 && install?.checks !== void 0 && install.installations.length > 0 && install.missing.length === 0 && install.checks.every((check2) => check2.ok);
}
__name(createdComplete, "createdComplete");
function watcher(live) {
  return (flowState) => live.update((ctx) => {
    ctx.state.flowState = flowState;
    if (flowState.status === "created" && createdComplete(ctx.state, flowState.app)) {
      ctx.finish(createdHtml(ctx.state, flowState.app));
      return;
    }
    if (flowState.status === "expired") {
      const s = ctx.state;
      s.nameState = {
        status: "late",
        reason: "no App came back from GitHub in time: GitHub may have refused the name"
      };
      s.nameGiven = false;
      delete s.flow;
      delete s.flowState;
      ctx.home();
      ctx.note("No App came back from GitHub. If GitHub said the name is taken, pick another.");
    }
  });
}
__name(watcher, "watcher");

// extensions/github/app-commands.ts
function registerAppCreation(sdk, creator, deps) {
  const form = sdk.forms.register(appForm(deps));
  sdk.commands.telegram({
    name: "github_app",
    description: "Create a GitHub App for this bot (owner only)",
    access: "owner",
    handle: /* @__PURE__ */ __name(async (run2) => {
      if (run2.chatId !== sdk.bot.ownerId) {
        return "Create GitHub Apps in your private chat with the bot.";
      }
      const prefill = parseAppCommand(run2.args);
      await form.open({
        chatId: run2.chatId,
        ...run2.threadId !== void 0 && { threadId: run2.threadId },
        input: prefill === void 0 ? {} : { prefill }
      });
      return void 0;
    }, "handle")
  });
  const start = /* @__PURE__ */ __name(async (request) => {
    const setup = await deps.setup();
    if (setup === void 0) {
      throw new CreateRefusal(
        "this bot's section isn't in the config file (a managed bot): add the App by hand"
      );
    }
    let binding = { kind: "bot" };
    if (request.for !== void 0) {
      const resolved = resolveFor(setup, request.for);
      if (typeof resolved === "string") {
        throw new CreateRefusal(resolved);
      }
      binding = resolved;
    }
    const login = deps.ownerLogin();
    const checked = await deps.checkName(request.name, request.org ?? login);
    if (checked.status === "taken") {
      throw new CreateRefusal(checked.reason);
    }
    const flow = await creator.start({
      name: request.name,
      presets: request.presets ?? [DEFAULT_PRESET],
      ...request.org !== void 0 && { org: request.org },
      ...request.mode !== void 0 && { mode: request.mode },
      ...request.signInApps !== void 0 && { signInApps: request.signInApps },
      ...request.org === void 0 && login !== void 0 && { expectedOwner: login },
      binding,
      ...request.repos !== void 0 && { repos: request.repos }
    });
    return {
      flow,
      note: checked.status === "unknown" ? ` The name couldn't be checked on GitHub (${checked.reason}): GitHub's page may still refuse it.` : ""
    };
  }, "start");
  sdk.tools.register({
    name: "app_create",
    owner: true,
    description: "Create a GitHub App for the bot through GitHub's manifest flow, which the bot runs itself (the owner's own sessions only). Starts one (name, presets, org, mode, for, repos) and gives the link or file the owner opens (the owner also gets the link in their private chat with the bot); given `flow`, tells where a started one is (with its link while it waits), and with `cancel` too, cancels it while it waits (its link stops working). The name is checked first (the bot's config and GitHub). The bot saves the App's key, adds it to the config (with `for`'s binding and the repositories) and tells the owner in Telegram; no secret reaches you.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "The App's name: lower-case letters, digits and single dashes, up to 34 (also its name in the config)."
        },
        presets: {
          type: "array",
          items: { type: "string" },
          description: `Permission presets, combined: ${presetHelp()}. Default ${DEFAULT_PRESET}.`
        },
        org: {
          type: "string",
          description: "The organization that owns the App (default: the owner's own account)."
        },
        mode: {
          type: "string",
          enum: [...APP_MODES],
          description: "Force a mode (default: the best that can work)."
        },
        sign_in_apps: {
          type: "array",
          items: { type: "string" },
          description: "Mini App ids people sign in through (the sign-in preset's callbacks)."
        },
        for: {
          type: "string",
          description: "Whom it is for: a role (`dev`), whose github-app it becomes, so every session holding the role (sandbox sessions included) acts as it. A role the bot doesn't define yet is added to roles: with dispatch: first-available. Default: the bot (no binding)."
        },
        repos: {
          type: "array",
          items: { type: "string" },
          description: "Repositories (owner/name) to install it on: added to the bot's extensions.github.repos."
        },
        flow: { type: "string", description: "A started flow's id: tells where it is." },
        cancel: {
          type: "boolean",
          description: "With flow: cancel it while it waits for GitHub (its link stops working)."
        }
      }
    },
    handle: /* @__PURE__ */ __name(async (input) => {
      const asked = parseAppCreateInput(input);
      if (typeof asked === "string") {
        return { text: asked, error: true };
      }
      if ("flow" in asked) {
        if (creator.state(asked.flow) === void 0) {
          return { text: `no flow ${asked.flow} on this switchboard`, error: true };
        }
        if (asked.cancel === true && !creator.cancel(asked.flow, "tool")) {
          const state2 = creator.state(asked.flow);
          return {
            text: `flow ${asked.flow} isn't waiting, so there is nothing to cancel: ${describeFlow(state2)}`,
            error: true
          };
        }
        const state = creator.state(asked.flow);
        const waiting = creator.waiting(asked.flow);
        const link = waiting?.link === void 0 ? "" : `; the link: ${waiting.link}`;
        return { text: `${describeFlow(state)}${link}`, data: { ...state } };
      }
      try {
        const { flow, note: note2 } = await start(asked);
        const told = flow.toldOwner === true ? " The owner got the link in their private chat with the bot." : "";
        return {
          text: `${flow.text}${told}${note2}
Flow ${flow.flow}: call again with flow to see how it went, or with flow and cancel to cancel it.`,
          data: {
            flow: flow.flow,
            mode: flow.mode,
            expiresAt: flow.expiresAt,
            ...flow.link !== void 0 && { link: flow.link },
            ...flow.file !== void 0 && { file: flow.file }
          }
        };
      } catch (error) {
        if (error instanceof CreateRefusal) {
          return { text: error.message, error: true };
        }
        throw error;
      }
    }, "handle")
  });
  sdk.skills.add(
    "`github_app_create` creates a GitHub App for the bot (the owner's own sessions only). The bot runs GitHub's manifest flow itself: it checks the name first, saves the App's key and secrets to files, adds the App to the bot's `extensions.github.apps` in config.yaml (after a backup) and tells the owner in Telegram, with the install link. With `for` (a role's name) the App becomes that role's `github-app` (a new role is added to `roles:`), so every session holding the role acts as it; `repos` go to the bot's `extensions.github.repos`. You only start it and pass on the link or file it gives (the bot also sends the owner the link in its private chat); call it with `flow` to see how it ended, or with `flow` and `cancel: true` to cancel one still waiting (its link stops working). The owner's `/github_app` form for the same name takes over a flow still waiting, cancelling it. The bot then reads its config again and uses the new App without a restart (unless the answer says one is needed), and checks it on GitHub (read only). The owner can also run `/github_app` in Telegram (a form), or `teleclaude github-app create` in a shell."
  );
}
__name(registerAppCreation, "registerAppCreation");
function describeFlow(state) {
  switch (state.status) {
    case "waiting":
      return `waiting for the owner (${state.mode} mode) until ${state.expiresAt}`;
    case "working":
      return "GitHub sent the App back: saving it";
    case "created":
      return `created the GitHub App ${state.app.name} (id ${state.app.id}${state.app.owner === void 0 ? "" : `, owned by ${state.app.owner}`}); its key: ${state.app.keyFile}; install it: ${state.app.installLink}.${state.app.expectedOwner === void 0 ? "" : ` GitHub made it for ${state.app.owner}, not ${state.app.expectedOwner} (kept).`}${state.app.install === void 0 ? "" : ` Installed on ${state.app.install.installations.map((seen) => seen.account).join(", ") || "nothing yet"}${state.app.install.missing.length === 0 ? "" : `; not on ${state.app.install.missing.join(", ")}`}.`}${state.app.install?.checks === void 0 ? "" : ` Checks: ${state.app.install.checks.map((check2) => `${check2.ok ? "\u2713" : "\u2715"} ${check2.line}`).join(" ")}`} ${!state.app.configWritten ? "The config wasn't written: add it by hand." : state.app.loaded?.live === true ? "The bot loaded it without a restart." : "Restart the bot's switchboard to load it."}`;
    case "failed":
      return `failed: ${state.error}`;
    case "expired":
      return "timed out: start again (if GitHub refused the name, pick another)";
    case "cancelled":
      return "cancelled";
  }
}
__name(describeFlow, "describeFlow");
function parseAppCreateInput(input) {
  const value2 = input ?? {};
  const known2 = [
    "name",
    "presets",
    "org",
    "mode",
    "sign_in_apps",
    "for",
    "repos",
    "flow",
    "cancel"
  ];
  const unknown = Object.keys(value2).filter((key) => !known2.includes(key));
  if (unknown.length > 0) {
    return `unknown field(s) ${unknown.join(", ")}`;
  }
  if (value2.cancel !== void 0 && typeof value2.cancel !== "boolean") {
    return "cancel must be true or false";
  }
  if (value2.flow !== void 0) {
    if (typeof value2.flow !== "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(value2.flow)) {
      return "flow must be a flow's id";
    }
    return value2.cancel === true ? { flow: value2.flow, cancel: true } : { flow: value2.flow };
  }
  if (value2.cancel === true) {
    return "cancel needs the flow to cancel";
  }
  if (typeof value2.name !== "string") {
    return "name the App";
  }
  const list3 = /* @__PURE__ */ __name((field, what) => field === void 0 ? void 0 : Array.isArray(field) && field.every((item) => typeof item === "string") ? field : `${what} must be a list of names`, "list");
  const presets = list3(value2.presets, "presets");
  if (typeof presets === "string") {
    return presets;
  }
  const signInApps = list3(value2.sign_in_apps, "sign_in_apps");
  if (typeof signInApps === "string") {
    return signInApps;
  }
  if (value2.org !== void 0 && typeof value2.org !== "string") {
    return "org must be an organization's login";
  }
  if (value2.mode !== void 0 && !APP_MODES.includes(value2.mode)) {
    return `mode must be one of ${APP_MODES.join(", ")}`;
  }
  const repos2 = list3(value2.repos, "repos");
  if (typeof repos2 === "string") {
    return repos2;
  }
  const badRepo = repos2?.find((repo) => !GITHUB_REPO.test(repo));
  if (badRepo !== void 0) {
    return `repos: ${badRepo.slice(0, 60)} isn't owner/name`;
  }
  let target;
  if (value2.for !== void 0) {
    if (typeof value2.for !== "string" || !ROLE_NAME2.test(value2.for) || value2.for === "generic") {
      return "for must be a role's name (one the bot defines, or a new one)";
    }
    target = { role: value2.for };
  }
  return {
    name: value2.name,
    ...presets !== void 0 && { presets },
    ...typeof value2.org === "string" && { org: value2.org },
    ...value2.mode !== void 0 && { mode: value2.mode },
    ...signInApps !== void 0 && { signInApps },
    ...target !== void 0 && { for: target },
    ...repos2 !== void 0 && { repos: [...new Set(repos2.map((repo) => repo.toLowerCase()))] }
  };
}
__name(parseAppCreateInput, "parseAppCreateInput");

// extensions/github/approve.ts
import { randomBytes as randomBytes5 } from "node:crypto";

// extensions/github/routes.ts
import { randomBytes as randomBytes4 } from "node:crypto";
var GITHUB_REPO_ROUTE = { read: "github", user: "github-user" };
var AUTH_RATE = { count: 20, windowMs: 6e4 };
var REQUEST_PATH = /^(\/[A-Za-z0-9._~-]+)*\/?$/;
function routeRepo(params) {
  return typeof params.repo === "string" ? params.repo.toLowerCase() : void 0;
}
__name(routeRepo, "routeRepo");
function checkRepo(params, known2) {
  const problems = [];
  const unknown = Object.keys(params).filter((key) => !known2.includes(key));
  if (unknown.length > 0) {
    problems.push(`unknown ${unknown.join(", ")} (type, ${known2.join(", ")})`);
  }
  if (typeof params.repo !== "string" || !GITHUB_REPO.test(params.repo)) {
    problems.push("repo must be the owner/name of a GitHub repository");
  }
  return problems;
}
__name(checkRepo, "checkRepo");
function githubReadRoute(deps) {
  return {
    type: GITHUB_REPO_ROUTE.read,
    methods: ["GET"],
    check: /* @__PURE__ */ __name((params) => checkRepo(params, ["repo"]), "check"),
    handle: /* @__PURE__ */ __name(async (request) => {
      const proxy = deps.proxy();
      if (proxy === void 0) {
        return failure(503, "unavailable", "the bot has no GitHub token configured");
      }
      const repo = routeRepo(request.route.params) ?? "";
      const answer = await proxy.get(
        repo,
        request.path.filter((part, at) => !(part === "" && at === request.path.length - 1)),
        request.query,
        request.headers["if-none-match"]
      );
      if (answer.status === 304) {
        return { status: 304, headers: answer.headers };
      }
      if (answer.status === 200) {
        return {
          status: 200,
          body: answer.body,
          contentType: "application/json; charset=utf-8",
          headers: answer.headers
        };
      }
      return failure(answer.status, answer.code, answer.message, answer.headers);
    }, "handle")
  };
}
__name(githubReadRoute, "githubReadRoute");
function githubUserRoute(deps) {
  return {
    type: GITHUB_REPO_ROUTE.user,
    methods: ["GET", "POST"],
    check: /* @__PURE__ */ __name((params) => {
      const problems = checkRepo(params, ["repo", "notify"]);
      const notify = params.notify;
      if (notify !== void 0 && notify !== "owner" && !(typeof notify === "number" && Number.isSafeInteger(notify) && notify !== 0)) {
        problems.push('notify must be "owner" or a chat id');
      }
      return problems;
    }, "check"),
    handle: /* @__PURE__ */ __name((request) => userRoute(deps, request), "handle")
  };
}
__name(githubUserRoute, "githubUserRoute");
async function userRoute(deps, request) {
  const repo = routeRepo(request.route.params) ?? "";
  const users = deps.users();
  if (users === void 0) {
    return failure(503, "unavailable", "the bot has no GitHub sign-in configured");
  }
  const app = request.app;
  if (app.isolation === "sandbox") {
    return failure(404, "not_found", "GitHub sign-in isn't available to sandboxed apps yet");
  }
  const person = request.person;
  if (person?.session === void 0) {
    return failure(403, "forbidden", "sign in to the app first");
  }
  if (!(deps.proxy()?.allows(repo) ?? false)) {
    return failure(403, "forbidden", "the bot doesn't allow apps that repository");
  }
  const method = request.method;
  const action = request.path.join("/");
  if (action === "me") {
    if (method !== "GET") {
      return failure(405, "bad_request", "me answers GET");
    }
    return { status: 200, json: await users.me(person.userId, repo) };
  }
  if ((action === "start" || action === "signout") && method !== "POST") {
    return failure(405, "bad_request", `${action} answers POST`);
  }
  if (action === "start") {
    const body = request.body;
    const asked = body?.return;
    const returnTo = asked === void 0 ? app.mountPath : returnPathOf(asked, app.mountPath);
    if (returnTo === void 0) {
      return failure(
        400,
        "bad_request",
        `return must be a path inside ${app.mountPath}, without a fragment`
      );
    }
    const named = body?.githubApp;
    if (named !== void 0 && typeof named !== "string") {
      return failure(
        400,
        "bad_request",
        "githubApp must be the name of one of the bot's GitHub Apps"
      );
    }
    const chosen = users.signInApp(named);
    if ("reason" in chosen) {
      return failure(400, "bad_request", chosen.reason);
    }
    const started = users.start({
      userId: person.userId,
      app: app.id,
      githubApp: chosen.app,
      sessionHash: person.session,
      redirectUri: `${app.url}_tc/github/callback`,
      returnTo
    });
    return { status: 200, json: { url: started.url } };
  }
  if (action === "signout") {
    await users.signOut(person.userId);
    deps.push(app.id, {
      channel: "user",
      type: "github.signed-out",
      data: {},
      audience: { userId: person.userId }
    });
    return { status: 200, json: { signedIn: false } };
  }
  const approve = /^pulls\/([1-9][0-9]{0,9})\/approve$/.exec(action);
  if (approve !== null) {
    if (method !== "POST") {
      return failure(405, "bad_request", "approve answers POST");
    }
    const sha = request.body?.sha;
    if (typeof sha !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(sha)) {
      return failure(
        400,
        "bad_request",
        "sha must be the pull request's head commit the page showed"
      );
    }
    const number = Number(approve[1]);
    const result = await users.approve({
      userId: person.userId,
      app: app.id,
      repo,
      number,
      sha: sha.toLowerCase()
    });
    if (!result.ok) {
      const [status, text4] = APPROVE_REFUSALS[result.reason];
      return failure(
        status,
        result.reason,
        text4,
        result.retryAfter !== void 0 ? { "retry-after": String(result.retryAfter) } : {}
      );
    }
    const notify = request.route.params.notify;
    if (notify === "owner" || typeof notify === "number") {
      await deps.approve.notify(
        notify,
        `\u2705 ${result.login} approved ${repo}#${number}${result.title === "" ? "" : ` "${result.title}"`} in ${app.title}${result.url === void 0 ? "" : `
${result.url}`}`
      );
    }
    return {
      status: 200,
      json: {
        approved: true,
        login: result.login,
        ...result.url !== void 0 && { url: result.url }
      }
    };
  }
  const comment = /^issues\/([1-9][0-9]{0,9})\/comments$/.exec(action);
  if (comment !== null) {
    if (method !== "POST") {
      return failure(405, "bad_request", "comments answers POST");
    }
    const body = request.body?.body;
    if (typeof body !== "string" || body === "") {
      return failure(400, "bad_request", "body must be the comment's text");
    }
    const number = Number(comment[1]);
    const result = await users.comment({ userId: person.userId, app: app.id, repo, number, body });
    if (!result.ok) {
      const [status, text4] = COMMENT_REFUSALS[result.reason];
      return failure(
        status,
        result.reason,
        text4,
        result.retryAfter !== void 0 ? { "retry-after": String(result.retryAfter) } : {}
      );
    }
    const notify = request.route.params.notify;
    if (notify === "owner" || typeof notify === "number") {
      await deps.approve.notify(
        notify,
        `\u{1F4AC} ${result.login} commented ${JSON.stringify(body)} on ${repo}#${number}${result.title === "" ? "" : ` "${result.title}"`} in ${app.title}${result.url === void 0 ? "" : `
${result.url}`}`
      );
    }
    return {
      status: 200,
      json: {
        commented: true,
        login: result.login,
        ...result.url !== void 0 && { url: result.url }
      }
    };
  }
  return failure(
    404,
    "not_found",
    "github-user routes answer me, start, signout, pulls/<n>/approve and issues/<n>/comments"
  );
}
__name(userRoute, "userRoute");
function callbackPage(botName) {
  return {
    path: "callback",
    session: false,
    handle: /* @__PURE__ */ __name(async (request) => {
      const app = request.app;
      const finish = `${app.mountPath}_tc/github/finish`;
      const nonce = randomBytes4(16).toString("base64");
      const script = `<script nonce="${nonce}">(function(){var p=document.getElementById("m"),q=new URLSearchParams(location.search);var body={state:q.get("state")||""};if(q.get("code"))body.code=q.get("code");if(q.get("error"))body.error=q.get("error");try{history.replaceState(null,"",location.pathname);}catch(e){}var home=${JSON.stringify(app.mountPath)};function back(to,reason){location.replace((to||home)+(reason?"#github=failed:"+reason:""));}if(!body.state){back(home,"expired");return;}fetch(${JSON.stringify(finish)},{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","X-Teleclaude":"1"},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(b){if(r.ok&&b&&b.return){back(b.return);}else if(r.status===401){p.textContent="The app's session ended. Open the app again from Telegram and sign in to GitHub once more.";}else{back(b&&b.return,(b&&b.reason)||"github");}});}).catch(function(){p.textContent="Signing in failed; go back to the app and try again.";});})();</script>`;
      const body = layoutPage({
        botName,
        body: `<h1>Signing in to GitHub</h1><p id="m">Signing in to GitHub\u2026</p><p class="muted">The bot takes you back to ${escapeHtml2(app.title)} in a moment.</p>`,
        scripts: script
      });
      return {
        status: 200,
        body,
        contentType: "text/html; charset=utf-8",
        headers: {
          "cache-control": "no-store",
          "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; connect-src ${originOf(app)}${finish}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors https://web.telegram.org https://*.telegram.org`,
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff"
        }
      };
    }, "handle")
  };
}
__name(callbackPage, "callbackPage");
function finishPage(deps) {
  return {
    path: "finish",
    session: true,
    methods: ["POST"],
    rate: AUTH_RATE,
    handle: /* @__PURE__ */ __name(async (request) => {
      const users = deps.users();
      const person = request.person;
      if (users === void 0 || person?.session === void 0) {
        return failure(404, "not_found", "no GitHub sign-in here");
      }
      const value2 = request.body ?? {};
      const text4 = /* @__PURE__ */ __name((field) => typeof field === "string" && /^[A-Za-z0-9._~-]{1,512}$/.test(field) ? field : void 0, "text");
      const state = text4(value2.state);
      if (state === void 0) {
        return { status: 400, json: { reason: "expired" } };
      }
      const code2 = text4(value2.code);
      const refused2 = value2.error === void 0 ? void 0 : text4(value2.error) ?? "error";
      const outcome = await users.finish({
        state,
        ...code2 !== void 0 && { code: code2 },
        ...refused2 !== void 0 && { error: refused2 },
        userId: person.userId,
        app: request.app.id,
        sessionHash: person.session
      });
      if (!outcome.ok) {
        return {
          status: outcome.reason === "unavailable" || outcome.reason === "github" ? 502 : 400,
          json: {
            reason: outcome.reason,
            ...outcome.returnTo !== void 0 && { return: outcome.returnTo }
          }
        };
      }
      deps.push(request.app.id, {
        channel: "user",
        type: "github.signed-in",
        data: { login: outcome.login },
        audience: { userId: person.userId }
      });
      return { status: 200, json: { return: outcome.returnTo, login: outcome.login } };
    }, "handle")
  };
}
__name(finishPage, "finishPage");
var APPROVE_REFUSALS = {
  not_allowed: [403, "the bot doesn't allow apps to approve (extensions.github.user-auth.actions)"],
  not_signed_in: [401, "sign in to GitHub first"],
  expired: [401, "the GitHub sign-in ran out: sign in again"],
  rate_limited: [429, "too many approvals: wait a minute"],
  not_found: [404, "no such pull request"],
  closed: [409, "the pull request isn't open"],
  stale_head: [409, "the pull request changed since it was shown: reload it"],
  own_pr: [409, "GitHub doesn't let you approve your own pull request"],
  no_permission: [403, "you can't push to this repository"],
  github: [502, "GitHub refused the approval or didn't answer"]
};
var COMMENT_REFUSALS = {
  not_allowed: [
    403,
    "the bot doesn't allow apps to comment (extensions.github.user-auth.actions and comments)"
  ],
  body_not_allowed: [
    403,
    "the bot doesn't allow that comment (extensions.github.user-auth.comments)"
  ],
  not_signed_in: [401, "sign in to GitHub first"],
  expired: [401, "the GitHub sign-in ran out: sign in again"],
  rate_limited: [429, "too many writes: wait a minute"],
  not_found: [404, "no such issue or pull request"],
  closed: [409, "the issue or pull request isn't open"],
  no_permission: [403, "you can't comment there"],
  github: [502, "GitHub refused the comment or didn't answer"]
};
function failure(status, code2, message, headers = {}) {
  return { status, json: { error: { code: code2, message } }, headers };
}
__name(failure, "failure");
function originOf(app) {
  return new URL(app.url).origin;
}
__name(originOf, "originOf");
function returnPathOf(value2, mountPath) {
  if (typeof value2 !== "string" || value2.length > 1024 || !value2.startsWith(mountPath)) {
    return void 0;
  }
  const [pathPart = "", query, ...more] = value2.split("?");
  if (more.length > 0 || !REQUEST_PATH.test(pathPart) || pathPart.split("/").some((part) => part === "." || part === "..") || query !== void 0 && !/^[A-Za-z0-9._~=&%+-]*$/.test(query)) {
    return void 0;
  }
  return value2;
}
__name(returnPathOf, "returnPathOf");

// extensions/github/approve.ts
var CONFIRM_MS = 3e4;
var KEPT_MS = 90 * 24 * 60 * 60 * 1e3;
var REFUSALS = {
  not_allowed: "This bot doesn't allow approving (extensions.github.user-auth.actions).",
  not_signed_in: "Sign in to GitHub in the app first.",
  expired: "Your GitHub sign-in ran out: sign in again in the app.",
  rate_limited: "Too many approvals just now: try again in a minute.",
  not_found: "GitHub can't find that pull request (or you can't see it).",
  closed: "That pull request isn't open any more.",
  stale_head: "The pull request changed since this message: look at it again.",
  own_pr: "That's your own pull request: GitHub doesn't let you approve it.",
  no_permission: "You can't push to that repository, so your approval wouldn't count.",
  github: "GitHub didn't take the approval: try again later."
};
var STORED = "approve:";
var ApproveButtons = class {
  static {
    __name(this, "ApproveButtons");
  }
  #deps;
  #now;
  /** First taps waiting for the second: `<user>:<button>` → when they expire. */
  #armed = /* @__PURE__ */ new Map();
  constructor(deps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }
  /**
   * Reads the head of a pull request (with the bot's token) and checks an
   * Approve button for it can work: apps are set up, the bot allows
   * approving, the app exists and has a `github-user` route for that
   * repository. Throws an Error saying what is missing.
   */
  async head(target) {
    const { apps } = this.#deps;
    const users = this.#deps.users();
    if (users === void 0 || !users.approves) {
      throw new Error(
        "Approve buttons need extensions.github.user-auth with actions: [approve] in the bot's config"
      );
    }
    const app = apps.get(target.app);
    if (app === void 0 || app.discarded) {
      throw new Error(`there is no app ${target.app}`);
    }
    if (routeFor(app, target.repo) === void 0) {
      throw new Error(
        `app ${target.app} has no github-user route for ${target.repo}, so nobody could sign in for it`
      );
    }
    const github = this.#deps.proxy();
    if (github === void 0 || !github.allows(target.repo)) {
      throw new Error(`the bot's extensions.github.repos doesn't list ${target.repo}`);
    }
    const answer = await github.get(
      target.repo,
      ["pulls", String(target.pr)],
      new URLSearchParams()
    );
    if (answer.status !== 200) {
      throw new Error(
        answer.status === 304 ? "GitHub's answer for the pull request was empty" : `couldn't read ${target.repo}#${target.pr} from GitHub: ${answer.message}`
      );
    }
    let pull;
    try {
      pull = JSON.parse(answer.body.toString("utf8"));
    } catch {
      throw new Error(`GitHub's answer for ${target.repo}#${target.pr} isn't JSON`);
    }
    if (pull.state !== "open") {
      throw new Error(`${target.repo}#${target.pr} isn't open`);
    }
    const sha = pull.head?.sha;
    if (typeof sha !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(sha)) {
      throw new Error(`GitHub gave no head commit for ${target.repo}#${target.pr}`);
    }
    return sha.toLowerCase();
  }
  /** Keeps a sent button's target; its id goes in the button's data. */
  remember(target) {
    const storage = this.#required();
    const now = this.#now();
    for (const key of storage.keys(STORED)) {
      const kept = storage.get(key);
      if (typeof kept?.at !== "number" || now - kept.at > KEPT_MS) {
        storage.delete(key);
      }
    }
    const id = randomBytes5(8).toString("base64url");
    storage.set(`${STORED}${id}`, { ...target, at: now });
    return id;
  }
  /** A sent button's target, while it is kept. */
  recall(id) {
    const kept = this.#required().get(`${STORED}${id}`);
    if (kept === void 0 || this.#now() - kept.at > KEPT_MS) {
      return void 0;
    }
    return { repo: kept.repo, pr: kept.pr, app: kept.app, sha: kept.sha };
  }
  #required() {
    if (this.#deps.storage === void 0) {
      throw new Error("Approve buttons need the extension's storage");
    }
    return this.#deps.storage;
  }
  /**
   * A press of an Approve button (`key`, the same for every press of that
   * button) by `userId`. The presser must be able to open the app; a first tap
   * only arms the button for {@link CONFIRM_MS}; the second approves as the
   * presser, with their own sign-in, at the head the message showed.
   */
  async press(input) {
    const { userId, target } = input;
    const { apps } = this.#deps;
    const users = this.#deps.users();
    if (users === void 0) {
      return {
        toast: "GitHub sign-in isn't set up for this bot any more.",
        alert: true,
        outcome: "unavailable"
      };
    }
    const found = apps.get(target.app);
    const app = found?.discarded === false ? found : void 0;
    const route = app === void 0 ? void 0 : routeFor(app, target.repo);
    if (app === void 0 || route === void 0) {
      return { toast: "The app behind this button is gone.", alert: true, outcome: "unavailable" };
    }
    if (!await apps.canOpen(app.id, userId)) {
      return {
        toast: `Only people who may open ${app.title} can approve from here.`,
        alert: true,
        outcome: "no-access"
      };
    }
    const link = users.linkOf(userId);
    const armedKey = `${userId}:${input.key}`;
    if (link === void 0 || link.state !== "active") {
      this.#armed.delete(armedKey);
      const signInLink = apps.directLink(app.id, `pr-${target.pr}`);
      return {
        toast: link?.state === "expired" ? `Your GitHub sign-in ran out: sign in again in ${app.title}.` : `Sign in to GitHub in ${app.title} first.`,
        alert: true,
        outcome: "sign-in",
        ...signInLink !== void 0 && { signInLink }
      };
    }
    const now = this.#now();
    this.#sweep(now);
    const armed = this.#armed.get(armedKey);
    if (armed === void 0 || armed < now) {
      this.#armed.set(armedKey, now + CONFIRM_MS);
      return {
        toast: `Tap Approve again within ${CONFIRM_MS / 1e3} seconds to approve #${target.pr} as @${link.login}.`,
        alert: true,
        outcome: "armed"
      };
    }
    this.#armed.delete(armedKey);
    const result = await users.approve({
      userId,
      app: app.id,
      repo: target.repo,
      number: target.pr,
      sha: target.sha
    });
    if (!result.ok) {
      const signInLink = result.reason === "expired" || result.reason === "not_signed_in" ? apps.directLink(app.id, `pr-${target.pr}`) : void 0;
      return {
        toast: REFUSALS[result.reason],
        alert: true,
        outcome: `refused:${result.reason}`,
        ...signInLink !== void 0 && { signInLink }
      };
    }
    if (route.notify !== void 0) {
      await this.notify(
        route.notify,
        `\u2705 ${result.login} approved ${target.repo}#${target.pr}${result.title === "" ? "" : ` "${result.title}"`} from a message button${result.url === void 0 ? "" : `
${result.url}`}`
      );
    }
    return {
      toast: `Approved #${target.pr} as @${result.login}.`,
      alert: false,
      outcome: "approved"
    };
  }
  /**
   * Tells whoever a github-user route names (`notify`) of a write made through
   * it. A failure is logged, never shown: the write is done.
   */
  async notify(notify, text4) {
    try {
      await this.#deps.apps.notify(notify, text4);
    } catch (cause) {
      this.#deps.warn?.("github.notify_failed", "couldn't tell of a GitHub action", {
        target: notify === "owner" ? "owner" : String(notify),
        error: cause.message.slice(0, 120)
      });
    }
  }
  #sweep(now) {
    for (const [key, until] of this.#armed) {
      if (until < now) {
        this.#armed.delete(key);
      }
    }
  }
};
function watchApproveOf(github, item) {
  const event = item;
  if (event === null || typeof event !== "object" || typeof event.repo !== "string") {
    return void 0;
  }
  const entry = github?.repos.find((repo) => repo.repo === event.repo);
  const watch = entry !== void 0 && typeof event.kind === "string" && typeof event.action === "string" ? watchForEvent(entry, githubEventName(event.kind, event.action)) : entry;
  return watch?.approveButton !== void 0 && typeof event.number === "number" && wantsApproveButton(watch, event) ? { repo: event.repo, pr: event.number, app: watch.approveButton.app } : void 0;
}
__name(watchApproveOf, "watchApproveOf");
function routeFor(app, repo) {
  if (app.isolation === "sandbox") {
    return void 0;
  }
  for (const route of app.routes) {
    if (route.type === GITHUB_REPO_ROUTE.user && routeRepo(route.params) === repo) {
      const notify = route.params.notify;
      return {
        repo,
        ...(notify === "owner" || typeof notify === "number") && { notify }
      };
    }
  }
  return void 0;
}
__name(routeFor, "routeFor");

// extensions/github/config.ts
import { homedir as homedir3 } from "node:os";
import path6 from "node:path";
function parseGithubSection(section, place) {
  const value2 = section ?? {};
  const access2 = parseGithubAccess(value2.access ?? {}, value2.accessAt ?? place.where, absolutePath);
  const watches = (value2.watch?.repos ?? []).flatMap((entry) => [
    entry,
    ...Object.values(entry.byEvent ?? {})
  ]);
  for (const repoWatch of watches) {
    if (repoWatch.approveButton === void 0) {
      continue;
    }
    const at = `watch.github.repos.${repoWatch.repo}.approve-button`;
    if (access2.userAuth?.actions.includes("approve") !== true) {
      throw new Error(
        `${at}: Approve buttons need extensions.github.user-auth with actions: [approve] in the bot's config`
      );
    }
    if (!access2.repos.includes(repoWatch.repo)) {
      throw new Error(`${at}: the bot's extensions.github.repos doesn't list ${repoWatch.repo}`);
    }
  }
  return {
    ...value2.watch !== void 0 && { watch: value2.watch },
    ...value2.webhook !== void 0 && { webhook: value2.webhook },
    access: access2,
    apps: access2.apps
  };
}
__name(parseGithubSection, "parseGithubSection");
function absolutePath(file, where) {
  const expanded = file === "~" || file.startsWith("~/") ? path6.join(homedir3(), file.slice(1)) : file;
  if (!path6.isAbsolute(expanded)) {
    throw new Error(`${where}: paths must be absolute or start with ~/`);
  }
  return path6.resolve(expanded);
}
__name(absolutePath, "absolutePath");

// extensions/github/watch.ts
var MAX_WATCH_BACKOFF_MS = 60 * 60 * 1e3;
var NOT_FOUND_RETRY_MS = 60 * 60 * 1e3;
var MAX_WATCH_ITEMS = 5e3;
function sourceEventOf(event) {
  return {
    target: event.repo,
    at: event.at,
    summary: event.kind === "release" ? `release ${event.tag ?? event.title} published: ${event.title}` : `${event.kind === "pr" ? "pull request" : "issue"} #${event.number} ${event.action}: ${event.title}`,
    url: event.url,
    data: { ...event }
  };
}
__name(sourceEventOf, "sourceEventOf");
function itemOf(event) {
  const data = event.data;
  return data !== void 0 && typeof data.repo === "string" && typeof data.number === "number" && (data.kind === "issue" || data.kind === "pr" || data.kind === "release") && typeof data.action === "string" ? {
    ...data,
    ...typeof data.url !== "string" && { url: event.url ?? "" },
    source: "github"
  } : void 0;
}
__name(itemOf, "itemOf");
function sourceWatchOf(watch, item) {
  return {
    route: watch.route,
    ...watch.delegate !== void 0 && { delegate: watch.delegate },
    ...watch.triage !== void 0 && { triage: watch.triage },
    ...watch.session !== void 0 && { session: watch.session },
    ...watch.role !== void 0 && { role: watch.role },
    ...watch.chat !== void 0 && { chat: watch.chat },
    ...watch.topic !== void 0 && { topic: watch.topic },
    text: item === void 0 ? watch.text : watchTextFor(watch, item),
    ...watch.format !== void 0 && { format: watch.format }
  };
}
__name(sourceWatchOf, "sourceWatchOf");
var GithubWatch = class {
  static {
    __name(this, "GithubWatch");
  }
  #deps;
  #now;
  #runs = /* @__PURE__ */ new Map();
  #delivered = /* @__PURE__ */ new Map();
  /** Repositories a delivery came for that no webhook watch takes, logged once each. */
  #unwatched = /* @__PURE__ */ new Set();
  #timer;
  #pausedUntil = 0;
  #running;
  #stopped = false;
  constructor(deps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }
  get #github() {
    return this.#deps.config();
  }
  /** The watch of a repository, when it takes this event. */
  watchFor(repo, event) {
    const item = itemOf(event);
    const watch = this.#github?.repos.find((candidate) => candidate.repo === repo);
    if (item === void 0 || watch === void 0 || !watch.events.includes(githubEventName(item.kind, item.action))) {
      return void 0;
    }
    return watchForEvent(watch, githubEventName(item.kind, item.action));
  }
  /** Starts polling, if anything is watched (webhook repositories wait for deliveries). */
  start() {
    const github = this.#github;
    if (github === void 0) {
      return;
    }
    this.#forgetOthers(github.repos.map((watch) => watch.repo));
    const first = this.#now() + (this.#deps.startDelayMs ?? 1e4);
    for (const watch of github.repos.filter(isPolled)) {
      this.#runs.set(watch.repo, { nextAt: first, failures: 0 });
    }
    this.#deps.log.info("watch.started", "watching GitHub repositories", {
      repos: github.repos.length,
      by_webhook: github.repos.filter((watch) => !isPolled(watch)).length,
      interval_ms: github.intervalMs
    });
    this.#schedule();
  }
  stop() {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#timer = void 0;
  }
  /**
   * A verified GitHub webhook delivery (its X-GitHub-Event and parsed body):
   * routed when it is an issue, pull request or release event for a repository this
   * bot watches with `source: webhook`, ignored otherwise (a polled
   * repository's events come from its polls, so none arrives twice).
   */
  async handleWebhook(name, payload) {
    const event = webhookEvent(name, payload);
    if (event === void 0) {
      return "ignored";
    }
    const watch = this.#github?.repos.find((repo) => repo.repo === event.repo);
    if (watch === void 0 || isPolled(watch)) {
      const first = !this.#unwatched.has(event.repo) && this.#unwatched.size < 100;
      if (first) {
        this.#unwatched.add(event.repo);
      }
      this.#deps.log[first ? "info" : "debug"](
        "watch.webhook_ignored",
        watch === void 0 ? "a delivery for a repository no watch takes: ignored" : "a delivery for a polled repository: ignored (its polls report it)",
        { repo: event.repo }
      );
      return "ignored";
    }
    this.#delivered.set(watch.repo, this.#now());
    await this.#emit({ ...event, via: "webhook" });
    return "routed";
  }
  /** Polls every repository that is due (all of them with `force`); tests call it directly. */
  async pollDue(force = false) {
    if (this.#running !== void 0) {
      return this.#running;
    }
    this.#running = this.#pollDue(force).finally(() => {
      this.#running = void 0;
    });
    return this.#running;
  }
  async #pollDue(force) {
    const github = this.#github;
    if (github === void 0) {
      return;
    }
    for (const watch of github.repos.filter(isPolled)) {
      const now = this.#now();
      if (now < this.#pausedUntil) {
        return;
      }
      const run2 = this.#runs.get(watch.repo) ?? { nextAt: now, failures: 0 };
      this.#runs.set(watch.repo, run2);
      if (!force && run2.nextAt > now) {
        continue;
      }
      await this.#pollRepo(watch, github.intervalMs, run2);
    }
  }
  /** A repository's cursor and item states, in the extension's storage. */
  repoState(repo) {
    const storage = this.#deps.storage;
    const items = /* @__PURE__ */ __name(() => storage.get(`items:${repo}`) ?? {}, "items");
    return {
      cursor: /* @__PURE__ */ __name(() => storage.get(`cursor:${repo}`), "cursor"),
      setCursor: /* @__PURE__ */ __name((cursor) => storage.set(`cursor:${repo}`, cursor), "setCursor"),
      states: /* @__PURE__ */ __name((wanted) => {
        const kept = items();
        const states = /* @__PURE__ */ new Map();
        for (const item of wanted) {
          const entry = kept[item];
          if (entry !== void 0) {
            states.set(item, entry[0]);
          }
        }
        return states;
      }, "states"),
      setStates: /* @__PURE__ */ __name((changed) => {
        if (changed.length === 0) {
          return;
        }
        const kept = items();
        for (const { item, state, updatedAt } of changed) {
          kept[item] = [state, updatedAt];
        }
        const newest = Object.entries(kept).sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_WATCH_ITEMS);
        storage.set(`items:${repo}`, Object.fromEntries(newest));
      }, "setStates")
    };
  }
  /** A repository's release cursor, in the extension's storage. */
  releaseState(repo) {
    const storage = this.#deps.storage;
    return {
      cursor: /* @__PURE__ */ __name(() => storage.get(`releases:${repo}`), "cursor"),
      setCursor: /* @__PURE__ */ __name((cursor) => storage.set(`releases:${repo}`, cursor), "setCursor")
    };
  }
  /** Forgets the cursors, items and releases of repositories no longer watched. */
  #forgetOthers(repos2) {
    const keep = new Set(repos2);
    const storage = this.#deps.storage;
    for (const prefix of ["cursor:", "items:", "releases:"]) {
      for (const key of storage.keys(prefix)) {
        if (!keep.has(key.slice(prefix.length))) {
          storage.delete(key);
        }
      }
    }
  }
  /**
   * Polls a repository: its issues and pull requests, then its releases, each
   * when the watch routes them. A refusal stops the rest until the next poll.
   */
  async #pollRepo(watch, intervalMs, run2) {
    const repo = watch.repo;
    const api = this.#deps.api ?? GITHUB_API;
    const polls = [];
    if (watchesItems(watch)) {
      polls.push({
        what: "a repository",
        poll: /* @__PURE__ */ __name(() => pollGithubRepo(repo, this.repoState(repo), this.#deps.http, this.#now(), api), "poll")
      });
    }
    if (watchesReleases(watch)) {
      polls.push({
        what: "a repository's releases",
        poll: /* @__PURE__ */ __name(() => pollGithubReleases(repo, this.releaseState(repo), this.#deps.http, this.#now(), api), "poll")
      });
    }
    for (const { what, poll } of polls) {
      if (!await this.#settle(repo, what, await poll(), intervalMs, run2)) {
        return;
      }
    }
  }
  /** Acts on one poll's outcome; false when it failed (and the next try is set). */
  async #settle(repo, what, outcome, intervalMs, run2) {
    const now = this.#now();
    const log = this.#deps.log;
    switch (outcome.kind) {
      case "ok": {
        run2.failures = 0;
        run2.lastPolledAt = now;
        run2.nextAt = now + intervalMs;
        delete run2.note;
        if (outcome.baseline === true) {
          log.info("watch.baseline", `first look at ${what}: earlier changes are not news`, {
            repo
          });
        }
        for (const event of outcome.events) {
          await this.#emit({ ...event, via: "poll" });
        }
        return true;
      }
      case "limited":
        this.#pausedUntil = outcome.retryAt;
        run2.nextAt = outcome.retryAt;
        run2.note = `rate-limited by GitHub until ${new Date(outcome.retryAt).toISOString()}`;
        log.warn("watch.rate_limited", "GitHub refused for the rate limit; polls wait", {
          repo,
          retry_at: outcome.retryAt
        });
        return false;
      case "not-found":
        run2.failures += 1;
        run2.nextAt = now + Math.max(intervalMs, NOT_FOUND_RETRY_MS);
        run2.note = "not found (only public repositories can be watched without a token)";
        log.warn("watch.not_found", "a watched repository is missing or private", { repo });
        return false;
      case "error": {
        run2.failures += 1;
        const wait = Math.min(intervalMs * 2 ** run2.failures, MAX_WATCH_BACKOFF_MS);
        run2.nextAt = now + wait;
        run2.note = `failing: ${outcome.message}`;
        log.warn("watch.poll_failed", "polling a repository failed; trying again later", {
          repo,
          error: outcome.message,
          retry_in_ms: wait
        });
        return false;
      }
    }
  }
  async #emit(event) {
    await this.#deps.source()?.emit(sourceEventOf(event));
  }
  #schedule() {
    if (this.#stopped) {
      return;
    }
    clearTimeout(this.#timer);
    const due = Math.min(...[...this.#runs.values()].map((run2) => run2.nextAt));
    if (!Number.isFinite(due)) {
      return;
    }
    const at = Math.max(due, this.#pausedUntil);
    this.#timer = setTimeout(
      () => {
        this.pollDue().catch((error) => {
          this.#deps.log.warn("watch.poll_failed", "a watch poll failed", {
            error: error.message
          });
        }).finally(() => this.#schedule());
      },
      // Every poll sets the next at least an interval (1 min) ahead, so this never spins.
      Math.max(0, at - this.#now())
    );
    this.#timer.unref?.();
  }
  /** The watches, one line each, with how each is doing (for status). */
  describe() {
    const github = this.#github;
    if (github === void 0) {
      return [];
    }
    const now = this.#now();
    return github.repos.map((watch) => {
      const run2 = this.#runs.get(watch.repo);
      const delivered = this.#delivered.get(watch.repo);
      const polled = !isPolled(watch) ? delivered !== void 0 ? `last delivery ${Math.max(0, Math.round((now - delivered) / 6e4))} min ago` : "no delivery yet" : run2?.lastPolledAt !== void 0 ? `last polled ${Math.max(0, Math.round((now - run2.lastPolledAt) / 6e4))} min ago` : "not polled yet";
      const count = this.#deps.source()?.queue(watch.repo);
      const parts = [describeRepoWatch(watch, github.intervalMs), run2?.note ?? polled];
      if (count !== void 0 && count.queued > 0) {
        parts.push(`${count.queued} queued for the next session`);
      }
      if (count !== void 0 && count.dropped > 0) {
        parts.push(`${count.dropped} dropped (queue full)`);
      }
      return parts.join("; ");
    });
  }
};

// extensions/github/handoff.ts
var USER_COLUMNS = [
  "user_id",
  "github_id",
  "login",
  "avatar",
  "access_token",
  "access_expires_at",
  "refresh_token",
  "refresh_expires_at",
  "state",
  "created_at",
  "last_used_at"
];
var ACTION_COLUMNS = [
  "id",
  "at",
  "user_id",
  "login",
  "app",
  "repo",
  "action",
  "target",
  "outcome"
];
function importHandoff(data, storage, users) {
  const handoff = data;
  if (handoff === null || typeof handoff !== "object" || handoff.version !== 1) {
    throw new Error("the GitHub handoff file isn't one this version reads");
  }
  const counts = { users: 0, actions: 0, repos: 0 };
  const rows = /* @__PURE__ */ __name((value2) => Array.isArray(value2) ? value2 : [], "rows");
  const userRows = rows(handoff.users);
  const actionRows = rows(handoff.actions);
  if (userRows.length + actionRows.length > 0) {
    const db = users();
    const insert = /* @__PURE__ */ __name((table, columns) => db.prepare(
      `INSERT OR IGNORE INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`
    ), "insert");
    const putUser = insert("github_users", USER_COLUMNS);
    const putAction = insert("github_actions", ACTION_COLUMNS);
    db.exec("BEGIN");
    try {
      for (const row of userRows) {
        counts.users += Number(putUser.run(...USER_COLUMNS.map((c) => value(row, c))).changes);
      }
      for (const row of actionRows) {
        counts.actions += Number(
          putAction.run(...ACTION_COLUMNS.map((c) => value(row, c))).changes
        );
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const repos2 = /* @__PURE__ */ new Set();
  for (const cursor of rows(handoff.cursors)) {
    const key = `cursor:${cursor.target}`;
    if (storage.get(key) === void 0) {
      storage.set(key, {
        ...cursor.since !== null && { since: cursor.since },
        ...cursor.url !== null && { url: cursor.url },
        ...cursor.etag !== null && { etag: cursor.etag },
        baselineAt: cursor.baseline_at,
        ...cursor.polled_at !== null && { polledAt: cursor.polled_at }
      });
      repos2.add(cursor.target);
    }
  }
  const items = /* @__PURE__ */ new Map();
  for (const row of rows(handoff.items)) {
    const list3 = items.get(row.target) ?? [];
    list3.push([row.item, [row.state, row.updated_at]]);
    items.set(row.target, list3);
  }
  for (const [target, list3] of items) {
    const key = `items:${target}`;
    if (storage.get(key) === void 0) {
      const newest = list3.sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_WATCH_ITEMS);
      storage.set(key, Object.fromEntries(newest));
      repos2.add(target);
    }
  }
  counts.repos = repos2.size;
  return counts;
}
__name(importHandoff, "importHandoff");
function value(row, column2) {
  const found = row[column2];
  return typeof found === "string" || typeof found === "number" ? found : null;
}
__name(value, "value");

// src/shared/spawn.ts
var SPAWN_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
function slugOf2(text4) {
  const words = text4.normalize("NFKD").replace(new RegExp("\\p{M}", "gu"), "").toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/[\s-]+/).filter((word) => word !== "");
  let slug = "";
  for (const word of words.slice(0, 5)) {
    const next = slug === "" ? word : `${slug}-${word}`;
    if (next.length > 30) {
      break;
    }
    slug = next;
  }
  slug = slug.slice(0, 30).replace(/-+$/, "");
  return SPAWN_NAME.test(slug) ? slug : void 0;
}
__name(slugOf2, "slugOf");

// extensions/github/open-items.ts
var OPEN_ITEMS_FRESH_MS = 6e4;
var OPEN_ITEMS_MAX = 300;
var PER_PAGE = 100;
var MAX_TITLE3 = 200;
var SLUG_ASK_MS = 8e3;
var SLUG3 = /^[a-z0-9]+(-[a-z0-9]+){0,4}$/;
var MAX_SLUG = 30;
var MAX_PAGE = 20;
var TYPES = ["feat", "fix", "docs", "refactor", "test", "chore", "ci", "build", "perf", "style"];
function typeOf(title) {
  const match = /^\s*([a-z]+)(?:\([^)]*\))?!?:/i.exec(title);
  const type = match?.[1]?.toLowerCase();
  return type !== void 0 && TYPES.includes(type) ? type : "feat";
}
__name(typeOf, "typeOf");
function bareTitle(title) {
  return title.replace(/^\s*[a-z]+(?:\([^)]*\))?!?:\s*/i, "");
}
__name(bareTitle, "bareTitle");
function itemOf2(value2, kind) {
  if (value2 === null || typeof value2 !== "object") {
    return void 0;
  }
  const raw = value2;
  const number = raw.number;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0) {
    return void 0;
  }
  if (kind === "issue" && raw.pull_request !== void 0 && raw.pull_request !== null) {
    return void 0;
  }
  const user = raw.user !== null && typeof raw.user === "object" ? raw.user : void 0;
  const item = {
    number,
    title: typeof raw.title === "string" ? raw.title.slice(0, MAX_TITLE3) : "",
    ...typeof user?.login === "string" && { author: user.login.slice(0, 64) }
  };
  if (kind === "pr") {
    const head2 = raw.head !== null && typeof raw.head === "object" ? raw.head : void 0;
    const base = raw.base !== null && typeof raw.base === "object" ? raw.base : void 0;
    const repoName = /* @__PURE__ */ __name((side) => {
      const repo = side?.repo;
      return repo !== null && typeof repo === "object" ? repo.full_name : void 0;
    }, "repoName");
    if (typeof head2?.ref === "string" && head2.ref.length <= 255) {
      item.branch = head2.ref;
    }
    const headRepo = repoName(head2);
    if (headRepo === void 0 || headRepo.toLowerCase() !== repoName(base)?.toLowerCase()) {
      item.fork = true;
    }
    if (raw.draft === true) {
      item.draft = true;
    }
  }
  return item;
}
__name(itemOf2, "itemOf");
var OpenItems = class {
  static {
    __name(this, "OpenItems");
  }
  #deps;
  #lists = /* @__PURE__ */ new Map();
  #urls = /* @__PURE__ */ new Map();
  /** One refresh per list at a time. */
  #refreshing = /* @__PURE__ */ new Map();
  /** Why the latest refresh of a list failed. */
  #failed = /* @__PURE__ */ new Map();
  constructor(deps) {
    this.#deps = deps;
  }
  #now() {
    return (this.#deps.now ?? Date.now)();
  }
  async #get(url, token, etag) {
    const headers = { ...HEADERS };
    if (token !== void 0) {
      headers.authorization = `Bearer ${token}`;
    }
    if (etag !== void 0) {
      headers["if-none-match"] = etag;
    }
    return this.#deps.http(url, headers);
  }
  /** Fetches a list again, page by page, each conditional on its ETag; throws with why not. */
  async #refresh(repo, kind) {
    const api = this.#deps.api ?? GITHUB_API;
    const token = await this.#deps.token(repo).catch(() => void 0);
    const items = [];
    for (let page2 = 1; page2 <= OPEN_ITEMS_MAX / PER_PAGE; page2++) {
      const path8 = kind === "issue" ? "issues" : "pulls";
      const url = `${api}/repos/${repo}/${path8}?state=open&sort=updated&direction=desc&per_page=${PER_PAGE}&page=${page2}`;
      const cached = this.#urls.get(url);
      const response = await this.#get(url, token, cached?.etag);
      let body;
      if (response.status === 304 && cached !== void 0) {
        body = cached.body;
      } else if (response.status === 200) {
        const json = await response.json();
        if (!Array.isArray(json)) {
          throw new Error("GitHub sent something other than a list");
        }
        body = json;
        const etag = response.header("etag");
        this.#urls.set(url, { ...etag !== void 0 && { etag }, body });
      } else if (response.status === 403 || response.status === 429) {
        throw new Error("GitHub's rate limit is reached");
      } else if (response.status === 404) {
        throw new Error(`GitHub does not show ${repo} to the bot`);
      } else {
        throw new Error(`GitHub answered ${response.status}`);
      }
      for (const value2 of body) {
        const item = itemOf2(value2, kind);
        if (item !== void 0) {
          items.push(item);
        }
      }
      if (body.length < PER_PAGE) {
        break;
      }
    }
    this.#lists.set(`${repo}\0${kind}`, { okAt: this.#now(), items });
  }
  /** A list, fetched again when older than a minute; the old one with its age when that fails. */
  async #list(repo, kind) {
    const key = `${repo}\0${kind}`;
    const held = this.#lists.get(key);
    if (held === void 0 || this.#now() - held.okAt >= OPEN_ITEMS_FRESH_MS) {
      let refresh = this.#refreshing.get(key);
      if (refresh === void 0) {
        refresh = this.#refresh(repo, kind).then(() => void this.#failed.delete(key)).catch((error) => {
          const reason = error.message.slice(0, 160);
          this.#failed.set(key, reason);
          this.#deps.log.warn("open_items.failed", "listing a repository's open items failed", {
            repo,
            kind,
            error: reason
          });
        }).finally(() => this.#refreshing.delete(key));
        this.#refreshing.set(key, refresh);
      }
      await refresh;
    }
    const now = this.#lists.get(key);
    const failed = this.#failed.get(key);
    if (now === void 0) {
      return {
        items: [],
        note: `GitHub is not answering (${failed ?? "no list"}): type the number`
      };
    }
    return {
      items: now.items,
      ...failed !== void 0 && { asOf: new Date(now.okAt).toISOString() }
    };
  }
  /** A page of a repository's open issues or pull requests. */
  async page(repo, kind, offset, limit) {
    const list3 = await this.#list(repo, kind);
    return {
      items: list3.items.slice(offset, offset + limit),
      total: list3.items.length,
      ...list3.asOf !== void 0 && { asOf: list3.asOf },
      ...list3.note !== void 0 && { note: list3.note }
    };
  }
  /** An issue's title: from the cache, else looked up on its own; undefined when there is none. */
  async issueTitle(repo, number) {
    const listed = this.#lists.get(`${repo}\0issue`)?.items.find((item) => item.number === number);
    if (listed !== void 0) {
      return listed.title;
    }
    const api = this.#deps.api ?? GITHUB_API;
    const token = await this.#deps.token(repo).catch(() => void 0);
    const response = await this.#get(`${api}/repos/${repo}/issues/${number}`, token);
    if (response.status === 404 || response.status === 410) {
      return void 0;
    }
    if (response.status !== 200) {
      throw new Error(`GitHub answered ${response.status}`);
    }
    const raw = await response.json();
    return raw !== null && typeof raw === "object" && typeof raw.title === "string" ? raw.title.slice(0, MAX_TITLE3) : void 0;
  }
};
function slugAnswer(answer) {
  const text4 = (typeof answer.text === "string" ? answer.text : "").trim().toLowerCase();
  return text4.length <= MAX_SLUG && SLUG3.test(text4) ? text4 : void 0;
}
__name(slugAnswer, "slugAnswer");
async function issueBranchOf(deps, repo, number) {
  const title = await deps.items.issueTitle(repo, number);
  if (title === void 0) {
    throw new Error(`${repo} has no issue #${number}`);
  }
  const type = typeOf(title);
  const fallback = slugOf2(bareTitle(title));
  const key = `slug:${repo}#${number}`;
  const cached = deps.storage.get(key);
  if (cached?.title === title && typeof cached.slug === "string" && SLUG3.test(cached.slug)) {
    return { type, slug: cached.slug, title };
  }
  let slug = fallback;
  if (!("off" in deps.slug)) {
    try {
      const answer = await deps.ask({
        task: "Suggest a kebab-case slug of at most five words for this GitHub issue's title, for a git branch name: lowercase ASCII letters and digits joined by dashes, at most 30 characters. Answer with the slug alone, as text.",
        data: { title },
        ...deps.slug.model !== void 0 && { model: deps.slug.model },
        timeoutMs: SLUG_ASK_MS
      });
      const suggested = slugAnswer(answer);
      if (suggested !== void 0) {
        slug = suggested;
        deps.storage.set(key, { title, slug });
      }
    } catch (error) {
      deps.log.debug("issue_branch.slug_fallback", "the slug's helper gave none", {
        repo,
        number,
        error: error.message.slice(0, 160)
      });
    }
  }
  return { type, ...slug !== void 0 && { slug }, title };
}
__name(issueBranchOf, "issueBranchOf");
function parseOpenItemsInput(input) {
  const value2 = input ?? {};
  if (typeof value2.repo !== "string" || !GITHUB_REPO.test(value2.repo)) {
    throw new Error("repo must be owner/name");
  }
  if (value2.kind !== "issue" && value2.kind !== "pr") {
    throw new Error("kind must be issue or pr");
  }
  const offset = value2.offset ?? 0;
  const limit = value2.limit ?? 8;
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) {
    throw new Error("offset must be a whole number from 0");
  }
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE) {
    throw new Error(`limit must be 1 to ${MAX_PAGE}`);
  }
  return { repo: value2.repo.toLowerCase(), kind: value2.kind, offset, limit };
}
__name(parseOpenItemsInput, "parseOpenItemsInput");
function parseIssueBranchInput(input) {
  const value2 = input ?? {};
  if (typeof value2.repo !== "string" || !GITHUB_REPO.test(value2.repo)) {
    throw new Error("repo must be owner/name");
  }
  const number = value2.number;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1 || number > 999999999) {
    throw new Error("number must be an issue's number");
  }
  return { repo: value2.repo.toLowerCase(), number };
}
__name(parseIssueBranchInput, "parseIssueBranchInput");

// extensions/github/settings-tools.ts
var GITHUB_CORE_SETTINGS = ["roles.*.github-app", "roles.*.dispatch"];
function describeEdit(outcome) {
  if (outcome.files.length === 0) {
    return "Nothing changed: the config says so already.";
  }
  const reload = outcome.reload;
  return [
    `Written to ${outcome.files.join(", ")} (backup: ${outcome.backups.join(", ")}).`,
    reload.restart.length === 0 ? `The bot took it at once (${reload.applied.join(", ") || "nothing to apply"}).` : `Applied now: ${reload.applied.join(", ") || "nothing"}. Needs a restart of the switchboard (the owner's /teleclaude restart): ${reload.restart.join("; ")}.`
  ].join(" ");
}
__name(describeEdit, "describeEdit");
var refused = /* @__PURE__ */ __name((text4) => ({ text: text4, error: true }), "refused");
async function edit(sdk, caller, edits, done) {
  try {
    const outcome = await sdk.settings.edit(caller, edits);
    sdk.log.info("github.settings_edited", "a session edited the GitHub settings", {
      by: caller.name ?? caller.identity,
      keys: edits.map((entry) => entry.path.join(".")).join(", ")
    });
    return {
      text: `${done} ${describeEdit(outcome)}`,
      data: {
        files: outcome.files,
        backups: outcome.backups,
        applied: outcome.reload.applied,
        restart: outcome.reload.restart
      }
    };
  } catch (error) {
    if (error instanceof SettingsRefusal) {
      return refused(`Not written: ${error.message}`);
    }
    throw error;
  }
}
__name(edit, "edit");
function roleOf(value2) {
  if (typeof value2 !== "string" || !ROLE_NAME2.test(value2)) {
    return { problem: "role must be a role's name (lower-case letters, digits and dashes)" };
  }
  if (value2 === "generic") {
    return { problem: "generic means no role: it can't be bound" };
  }
  return value2;
}
__name(roleOf, "roleOf");
function registerSettingsTools(sdk, deps) {
  const defined = /* @__PURE__ */ __name((role) => sdk.bot.roles().find((entry) => entry.name === role) !== void 0, "defined");
  sdk.tools.register({
    name: "app_bind",
    settings: true,
    description: "Bind one of the bot's GitHub Apps to a role (roles.<role>.github-app), so every session holding the role acts as that App on GitHub. Only for sessions holding a role with settings: true. Writes the config (comments kept, a backup first, checked before writing) and reloads it. A role the bot doesn't define is refused unless `create` is true (it is added with dispatch: first-available).",
    inputSchema: {
      type: "object",
      properties: {
        role: { type: "string", description: "The role's name." },
        app: { type: "string", description: "The App's name, one of extensions.github.apps." },
        create: {
          type: "boolean",
          description: "Add the role to roles: when the bot doesn't define it yet."
        }
      },
      required: ["role", "app"]
    },
    handle: /* @__PURE__ */ __name(async (input, caller) => {
      const value2 = input ?? {};
      const unknown = Object.keys(value2).filter((key) => !["role", "app", "create"].includes(key));
      if (unknown.length > 0) {
        return refused(`unknown field(s) ${unknown.join(", ")}`);
      }
      const role = roleOf(value2.role);
      if (typeof role !== "string") {
        return refused(role.problem);
      }
      const all = deps.config().apps;
      const apps = all.map((app) => app.name);
      if (typeof value2.app !== "string" || !apps.includes(value2.app)) {
        return refused(
          apps.length === 0 ? "the bot has no GitHub App (extensions.github.apps): create one with /github_app first" : `app must be one of the bot's GitHub Apps: ${apps.join(", ")}`
        );
      }
      const chosen = all.find((app) => app.name === value2.app);
      if (chosen !== void 0 && !canMintTokens(chosen)) {
        return refused(`${signInOnly(chosen.name)}: a role acts as an App with a key`);
      }
      if (value2.create !== void 0 && typeof value2.create !== "boolean") {
        return refused("create must be true or false");
      }
      const isNew = !defined(role);
      if (isNew && value2.create !== true) {
        return refused(
          `the bot defines no role ${role} (${sdk.bot.roles().map((entry) => entry.name).join(", ")}): give create: true to add it`
        );
      }
      return edit(
        sdk,
        caller,
        [
          ...isNew ? [
            {
              scope: "core",
              path: ["roles", role, "dispatch"],
              value: NEW_ROLE_DISPATCH,
              ifAbsent: true
            }
          ] : [],
          { scope: "core", path: ["roles", role, "github-app"], value: value2.app }
        ],
        `Bound the GitHub App ${value2.app} to the role ${role}${isNew ? " (a new role, dispatch first-available)" : ""}.`
      );
    }, "handle")
  });
  sdk.tools.register({
    name: "app_unbind",
    settings: true,
    description: "Unbind a role's GitHub App (removes roles.<role>.github-app): its holders then get the bot's default App for each repository. Only for sessions holding a role with settings: true. Writes the config carefully and reloads it.",
    inputSchema: {
      type: "object",
      properties: { role: { type: "string", description: "The role's name." } },
      required: ["role"]
    },
    handle: /* @__PURE__ */ __name(async (input, caller) => {
      const value2 = input ?? {};
      const unknown = Object.keys(value2).filter((key) => key !== "role");
      if (unknown.length > 0) {
        return refused(`unknown field(s) ${unknown.join(", ")}`);
      }
      const role = roleOf(value2.role);
      if (typeof role !== "string") {
        return refused(role.problem);
      }
      const bound = sdk.bot.roles().find((entry) => entry.name === role);
      if (bound === void 0) {
        return refused(`the bot defines no role ${role}`);
      }
      if (bound.githubApp === void 0) {
        return refused(`the role ${role} has no GitHub App bound`);
      }
      return edit(
        sdk,
        caller,
        [{ scope: "core", path: ["roles", role, "github-app"] }],
        `Unbound the GitHub App ${bound.githubApp} from the role ${role}.`
      );
    }, "handle")
  });
  sdk.tools.register({
    name: "repos",
    settings: true,
    description: "Set the repositories the bot's sessions get GitHub tokens for (extensions.github.repos): `set` replaces the list, `add` and `remove` change it. Only for sessions holding a role with settings: true. Writes the config carefully and reloads it.",
    inputSchema: {
      type: "object",
      properties: {
        set: { type: "array", items: { type: "string" }, description: "The whole list." },
        add: { type: "array", items: { type: "string" }, description: "owner/name to add." },
        remove: {
          type: "array",
          items: { type: "string" },
          description: "owner/name to take out."
        }
      }
    },
    handle: /* @__PURE__ */ __name(async (input, caller) => {
      const value2 = input ?? {};
      const unknown = Object.keys(value2).filter((key) => !["set", "add", "remove"].includes(key));
      if (unknown.length > 0) {
        return refused(`unknown field(s) ${unknown.join(", ")}`);
      }
      const lists = {
        set: void 0,
        add: void 0,
        remove: void 0
      };
      for (const key of ["set", "add", "remove"]) {
        const list3 = value2[key];
        if (list3 === void 0) {
          continue;
        }
        if (!Array.isArray(list3) || !list3.every((repo) => typeof repo === "string")) {
          return refused(`${key} must be a list of owner/name`);
        }
        const bad = list3.find((repo) => !GITHUB_REPO.test(repo));
        if (bad !== void 0) {
          return refused(`${key}: ${bad.slice(0, 60)} isn't owner/name`);
        }
        lists[key] = list3.map((repo) => repo.toLowerCase());
      }
      if (lists.set === void 0 && lists.add === void 0 && lists.remove === void 0) {
        return refused("give set, add or remove");
      }
      if (lists.set !== void 0 && (lists.add !== void 0 || lists.remove !== void 0)) {
        return refused("give set alone, or add and remove");
      }
      const current = deps.config().access?.repos ?? [];
      const drop = new Set(lists.remove ?? []);
      const next = [
        ...new Set([...lists.set ?? current, ...lists.add ?? []].filter((r) => !drop.has(r)))
      ];
      return edit(
        sdk,
        caller,
        [{ path: ["repos"], value: next }],
        next.length === 0 ? "The bot's extensions.github.repos is empty now: no session gets a token." : `The bot's extensions.github.repos: ${next.join(", ")}.`
      );
    }, "handle")
  });
  sdk.tools.register({
    name: "app_bindings",
    settings: true,
    description: "List the bot's GitHub Apps, which role each is bound to (roles.<role>.github-app), and the repositories sessions get tokens for. Only for sessions holding a role with settings: true.",
    inputSchema: { type: "object", properties: {} },
    handle: /* @__PURE__ */ __name(async () => {
      const config = deps.config();
      const apps = config.apps.map((app) => app.name);
      const keyless = config.apps.filter((app) => !canMintTokens(app)).map((app) => app.name);
      const roles2 = sdk.bot.roles();
      const bound = roles2.filter((role) => role.githubApp !== void 0);
      const repos2 = config.access?.repos ?? [];
      const lines = [
        `The bot's GitHub Apps: ${apps.join(", ") || "none"}.`,
        ...keyless.length === 0 ? [] : [
          `Sign-in only (no key: people sign in through them; never a session's token): ${keyless.join(", ")}.`
        ],
        bound.length === 0 ? "No role is bound to an App: every session gets the bot's default App for each repository (the first of its Apps installed there)." : `Bound: ${bound.map(
          (role) => `${role.name} \u2192 ${role.githubApp}${keyless.includes(role.githubApp) ? " (sign-in only: its sessions get no token from it!)" : apps.includes(role.githubApp) ? "" : " (not one of the bot's Apps!)"}`
        ).join("; ")}.`,
        `Roles that may edit settings: ${roles2.filter((role) => role.settings).map((role) => role.name).join(", ") || "none"}.`,
        `Repositories (extensions.github.repos): ${repos2.join(", ") || "none"}.`
      ];
      return {
        text: lines.join("\n"),
        data: {
          apps,
          bindings: Object.fromEntries(bound.map((role) => [role.name, role.githubApp])),
          settingsRoles: roles2.filter((role) => role.settings).map((role) => role.name),
          repos: repos2
        }
      };
    }, "handle")
  });
  sdk.skills.add(
    "The GitHub settings tools, for sessions holding a role with `settings: true` (others are refused): `github_app_bindings` lists the bot's Apps, the roles they are bound to and the repositories; `github_app_bind` binds an App to a role (`create: true` adds a new role), so every session holding the role acts as that App; `github_app_unbind` takes a role's App away (its holders get the bot's default App); `github_repos` sets the repositories sessions get tokens for (`set`, or `add` and `remove`). Each writes the config file that holds the key (comments kept, a backup first, checked before writing) and reloads it; the answer says what was applied and what needs a restart. Only do it when the person whose word counts here asks."
  );
}
__name(registerSettingsTools, "registerSettingsTools");

// extensions/github/token-link.ts
var TOKEN_SECRET_NAME = "github-token";
function registerTokenLink(sdk, deps) {
  const setTokenFile = deps.setTokenFile ?? setGithubTokenFile;
  const received = /* @__PURE__ */ __name(async (file) => {
    const config = sdk.bot.config;
    if (config === void 0) {
      return;
    }
    let written;
    try {
      written = await setTokenFile({
        file: config.file,
        section: config.section,
        tokenFile: file
      });
    } catch (error) {
      const why = error instanceof ConfigEditError ? error.message : "the config couldn't be edited";
      sdk.log.warn(
        "github.token_link.config_failed",
        "the token's file couldn't go in the config",
        {
          error: why
        }
      );
      await sdk.telegram.owner(
        `The GitHub token arrived (${file}), but the config wasn't changed: ${why}. Set extensions.github.token-file: ${file} by hand, then reload the config.`
      );
      return;
    }
    let outcome;
    let reloadError;
    try {
      outcome = await sdk.bot.reloadConfig();
    } catch (error) {
      reloadError = error.message;
    }
    const whose = reloadError === void 0 ? await deps.taken() : void 0;
    const restart = outcome?.restart.filter((line) => line.startsWith("extensions.github")) ?? [];
    sdk.log.info("github.token_link.taken", "the bot's GitHub token came through a secret link", {
      ...written.replaced !== void 0 && { replaced: written.replaced },
      live: reloadError === void 0 && restart.length === 0 ? 1 : 0
    });
    const replaced = written.replaced === void 0 || written.replaced === "token-file" ? "" : ` (in place of its ${written.replaced})`;
    const state = reloadError !== void 0 ? ` The config didn't reload (${reloadError}): reload it, or restart the switchboard.` : restart.length > 0 ? ` Restart the switchboard to use it: ${restart.join("; ")}.` : ` The bot uses it now, without a restart${whose === void 0 ? "" : `: ${whose}`}.`;
    await sdk.telegram.owner(
      `The GitHub token arrived. It is in ${file}, and the bot's extensions.github.token-file points at it${replaced}${written.backup === void 0 ? " (it already did)" : ` (the config's backup: ${written.backup})`}.${state}`
    );
  }, "received");
  const send = /* @__PURE__ */ __name(async (ask) => {
    if (sdk.bot.config === void 0) {
      throw new Error(
        "this bot's section isn't in the config file (a managed bot): set extensions.github.token-file by hand"
      );
    }
    const current = deps.current();
    const replaces = current === void 0 ? "" : ` It replaces the bot's current token (its ${current}).`;
    const sent = await sdk.links.secret(
      {
        label: "GitHub token",
        target: TOKEN_SECRET_NAME,
        text: `The bot's GitHub token: tap the button to enter it on a private page (a personal access token, or one an App's installation gives). It goes to the bot's machine only, never through Telegram, and nobody can read it back; the bot then uses it at once.${replaces} The link works once.`,
        ...ask.chatId !== void 0 && { chatId: ask.chatId },
        ...ask.threadId !== void 0 && { threadId: ask.threadId },
        ...ask.identity !== void 0 && { identity: ask.identity }
      },
      received
    );
    return sent.summary;
  }, "send");
  sdk.commands.telegram({
    name: "github_token",
    description: "Hand the bot its GitHub token through a private link (owner only)",
    access: "owner",
    handle: /* @__PURE__ */ __name(async (run2) => {
      if (run2.chatId !== sdk.bot.ownerId) {
        return "Hand over the bot's GitHub token in your private chat with the bot.";
      }
      try {
        await send({ chatId: run2.chatId });
        return void 0;
      } catch (error) {
        return `No link: ${error.message}`;
      }
    }, "handle")
  });
  sdk.tools.register({
    name: "token_link",
    owner: true,
    description: "Send the bot's owner a one-time private link to enter the bot's GitHub token (the owner's own sessions only). The token is written to a file only the owner can read, the bot's extensions.github.token-file is set to it and the config reloaded, so the bot uses it at once. The token never reaches you, the chat or the logs; you get only where the link went.",
    inputSchema: { type: "object", properties: {} },
    handle: /* @__PURE__ */ __name(async (input, caller) => {
      if (Object.keys(input ?? {}).length > 0) {
        return { text: "github_token_link takes no fields", error: true };
      }
      try {
        const summary = await send({
          ...caller.identity !== void 0 && { identity: caller.identity }
        });
        return { text: summary };
      } catch (error) {
        return { text: error.message, error: true };
      }
    }, "handle")
  });
  sdk.skills.add(
    "`github_token_link` sends the bot's owner a one-time private link to enter the bot's GitHub token (the owner's own sessions only): the bot then sets `extensions.github.token-file` to it and uses it at once. Offer it when the bot has no GitHub access yet and the owner wants a token rather than a GitHub App, or to replace the token. Never ask for a token in the chat. The owner can also run `/github_token` in Telegram, or `teleclaude github-app token` in a shell."
  );
}
__name(registerTokenLink, "registerTokenLink");

// extensions/github/user-store.ts
var GITHUB_USERS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS github_users (
    user_id            INTEGER PRIMARY KEY,  -- Telegram user id
    github_id          INTEGER NOT NULL,
    login              TEXT    NOT NULL,
    avatar             TEXT,
    access_token       TEXT    NOT NULL,     -- encrypted (AES-256-GCM, base64url)
    access_expires_at  INTEGER,              -- ms; NULL: the token doesn't expire
    refresh_token      TEXT,                 -- encrypted; NULL without expiring tokens
    refresh_expires_at INTEGER,
    state              TEXT    NOT NULL,     -- active | pending | expired
    created_at         INTEGER NOT NULL,
    last_used_at       INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS github_actions (
    id         INTEGER PRIMARY KEY,
    at         INTEGER NOT NULL,
    user_id    INTEGER NOT NULL,
    login      TEXT    NOT NULL,
    app        TEXT    NOT NULL,
    repo       TEXT    NOT NULL,
    action     TEXT    NOT NULL,             -- approve
    target     TEXT    NOT NULL,             -- e.g. pull/12@<sha>
    outcome    TEXT    NOT NULL
  );
`;
var GithubUserStore = class {
  static {
    __name(this, "GithubUserStore");
  }
  #db;
  constructor(db) {
    this.#db = db;
    const columns = db.prepare("PRAGMA table_info(github_users)").all();
    if (columns.length > 0 && !columns.some((column2) => column2.name === "github_app")) {
      db.exec("ALTER TABLE github_users ADD COLUMN github_app TEXT");
    }
  }
  get(userId) {
    const raw = this.#db.prepare("SELECT * FROM github_users WHERE user_id = ?").get(userId);
    return raw === void 0 ? void 0 : rowOf(raw);
  }
  /** Every linked Telegram user id. */
  userIds() {
    return this.#db.prepare("SELECT user_id FROM github_users ORDER BY user_id").all().map((row) => row.user_id);
  }
  put(row) {
    this.#db.prepare(
      `INSERT INTO github_users (user_id, github_id, login, avatar, access_token, access_expires_at,
           refresh_token, refresh_expires_at, state, created_at, last_used_at, github_app)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET github_id = excluded.github_id, login = excluded.login,
           avatar = excluded.avatar, access_token = excluded.access_token,
           access_expires_at = excluded.access_expires_at, refresh_token = excluded.refresh_token,
           refresh_expires_at = excluded.refresh_expires_at, state = excluded.state,
           last_used_at = excluded.last_used_at, github_app = excluded.github_app`
    ).run(
      row.userId,
      row.githubId,
      row.login,
      row.avatar ?? null,
      row.accessToken,
      row.accessExpiresAt ?? null,
      row.refreshToken ?? null,
      row.refreshExpiresAt ?? null,
      row.state,
      row.createdAt,
      row.lastUsedAt,
      row.githubApp ?? null
    );
  }
  setState(userId, state) {
    this.#db.prepare("UPDATE github_users SET state = ? WHERE user_id = ?").run(state, userId);
  }
  touch(userId, at) {
    this.#db.prepare("UPDATE github_users SET last_used_at = ? WHERE user_id = ?").run(at, userId);
  }
  delete(userId) {
    this.#db.prepare("DELETE FROM github_users WHERE user_id = ?").run(userId);
  }
  /** An audit row for a write an app asked for in a person's name: no token, no text. */
  recordAction(row) {
    this.#db.prepare(
      `INSERT INTO github_actions (at, user_id, login, app, repo, action, target, outcome)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(row.at, row.userId, row.login, row.app, row.repo, row.action, row.target, row.outcome);
  }
  /** The latest audit rows, newest first. */
  recentActions(limit = 50) {
    return this.#db.prepare(
      "SELECT at, user_id, login, app, repo, action, target, outcome FROM github_actions ORDER BY id DESC LIMIT ?"
    ).all(limit).map((raw) => ({
      at: raw.at,
      userId: raw.user_id,
      login: raw.login,
      app: raw.app,
      repo: raw.repo,
      action: raw.action,
      target: raw.target,
      outcome: raw.outcome
    }));
  }
  /** Drops every link (their tokens can't be read any more: a lost or changed key). */
  clear() {
    this.#db.exec("DELETE FROM github_users");
  }
};
function rowOf(raw) {
  return {
    userId: raw.user_id,
    githubId: raw.github_id,
    login: raw.login,
    ...raw.avatar !== null && { avatar: raw.avatar },
    accessToken: raw.access_token,
    ...raw.access_expires_at !== null && { accessExpiresAt: raw.access_expires_at },
    ...raw.refresh_token !== null && { refreshToken: raw.refresh_token },
    ...raw.refresh_expires_at !== null && { refreshExpiresAt: raw.refresh_expires_at },
    state: raw.state === "pending" || raw.state === "expired" ? raw.state : "active",
    createdAt: raw.created_at,
    lastUsedAt: raw.last_used_at,
    ...typeof raw.github_app === "string" && { githubApp: raw.github_app }
  };
}
__name(rowOf, "rowOf");

// extensions/github/users.ts
import {
  createCipheriv,
  createDecipheriv,
  createHash as createHash2,
  randomBytes as randomBytes6,
  timingSafeEqual as timingSafeEqual2
} from "node:crypto";
import { mkdir as mkdir2, readFile as readFile8, writeFile } from "node:fs/promises";
import path7 from "node:path";
var GITHUB_WEB = "https://github.com";
var GITHUB_API3 = "https://api.github.com";
var SIGN_IN_TTL_MS = 10 * 60 * 1e3;
var REFRESH_AHEAD_MS = 5 * 60 * 1e3;
var CAN_WRITE_TTL_MS = 5 * 60 * 1e3;
var MAX_PENDING = 500;
var MAX_PENDING_PER_USER = 5;
var TIMEOUT_MS6 = 15e3;
var SECRET_REREAD_MS = 6e4;
var KEY_BYTES = 32;
var WRITE_LIMIT = { count: 10, windowMs: 6e4 };
var GithubUsers = class {
  static {
    __name(this, "GithubUsers");
  }
  #deps;
  #fetch;
  #now;
  #pending = /* @__PURE__ */ new Map();
  /** Refreshes in flight, per person: two requests never spend the same refresh token. */
  #refreshing = /* @__PURE__ */ new Map();
  #canWrite = /* @__PURE__ */ new Map();
  /** Recent writes per person (times), for WRITE_LIMIT. */
  #writes = /* @__PURE__ */ new Map();
  #key;
  /** Each sign-in App's client secret, by App name, re-read after a minute. */
  #secrets = /* @__PURE__ */ new Map();
  constructor(deps) {
    this.#deps = deps;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
  }
  /**
   * Takes a reloaded `user-auth` (its sign-in Apps and actions). Its key file
   * can't change live (the stored sign-ins are encrypted with it): false then,
   * and nothing changes.
   */
  update(config) {
    if (config.keyFile !== this.#deps.config.keyFile) {
      return false;
    }
    this.#deps = { ...this.#deps, config };
    this.#secrets.clear();
    this.#canWrite.clear();
    return true;
  }
  /** The write actions apps may offer (`user-auth.actions`). */
  get actions() {
    return this.#deps.config.actions;
  }
  /** The names of the bot's Apps people may sign in through. */
  get signInApps() {
    return this.#deps.config.apps.map((app) => app.name);
  }
  /**
   * The App a sign-in goes through: the one named (the page's choice), or,
   * named none, the bot's only sign-in App. Undefined with the reason when
   * there is no such App, or several to choose from.
   */
  signInApp(name) {
    const apps = this.#deps.config.apps;
    if (name !== void 0) {
      const app = apps.find((candidate) => candidate.name === name);
      return app === void 0 ? {
        reason: `the bot has no GitHub App ${name} to sign in through (${this.signInApps.join(", ")})`
      } : { app };
    }
    const [only] = apps;
    if (apps.length === 1 && only !== void 0) {
      return { app: only };
    }
    return {
      reason: `name the GitHub App to sign in through (githubApp): ${this.signInApps.join(", ")}`
    };
  }
  /**
   * Starts a sign-in for a person in an app session: the authorize URL to
   * navigate to. The state is random, single-use, bound to the person, the
   * app and the session, and lives 10 minutes in memory only. `githubApp`
   * names the bot's App to sign in through (see signInApp).
   */
  start(input) {
    this.#prune();
    const mine = [...this.#pending.entries()].filter(([, entry]) => entry.userId === input.userId);
    for (const [state2] of mine.slice(0, Math.max(0, mine.length - MAX_PENDING_PER_USER + 1))) {
      this.#pending.delete(state2);
    }
    while (this.#pending.size >= MAX_PENDING) {
      const oldest = this.#pending.keys().next().value;
      if (oldest === void 0) {
        break;
      }
      this.#pending.delete(oldest);
    }
    const state = randomBytes6(32).toString("base64url");
    const verifier = randomBytes6(32).toString("base64url");
    const { githubApp, ...rest } = input;
    this.#pending.set(state, {
      ...rest,
      githubApp: githubApp.name,
      verifier,
      expiresAt: this.#now() + SIGN_IN_TTL_MS
    });
    const url = new URL("/login/oauth/authorize", GITHUB_WEB);
    url.search = new URLSearchParams({
      client_id: githubApp.clientId,
      redirect_uri: input.redirectUri,
      state,
      code_challenge: createHash2("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256"
    }).toString();
    this.#log("info", "github.signin.started", "a GitHub sign-in started", {
      user: input.userId,
      app: input.app
    });
    return { url: url.toString() };
  }
  /**
   * Finishes a sign-in from the callback: the state is taken (once) and must
   * belong to this person, app and session; the code is redeemed with the
   * client secret and the PKCE verifier, and the person's GitHub account read.
   */
  async finish(input) {
    const pending = this.#take(input.state);
    if (pending === void 0) {
      return this.#failed("expired", input);
    }
    if (pending.userId !== input.userId || pending.app !== input.app || !sameText(pending.sessionHash, input.sessionHash)) {
      return this.#failed("mismatch", input, pending.returnTo);
    }
    if (input.error !== void 0 || input.code === void 0) {
      return this.#failed("denied", input, pending.returnTo);
    }
    const githubApp = this.#appNamed(pending.githubApp);
    const secret = githubApp === void 0 ? void 0 : await this.#clientSecret(githubApp);
    const key = await this.#keyBuffer();
    if (githubApp === void 0 || secret === void 0 || key === void 0) {
      return this.#failed("unavailable", input, pending.returnTo);
    }
    const tokens = await this.#exchange(
      {
        client_id: githubApp.clientId,
        client_secret: secret.reveal(),
        code: input.code,
        redirect_uri: pending.redirectUri,
        code_verifier: pending.verifier
      },
      "code"
    );
    if (!tokens.ok) {
      return this.#failed("github", input, pending.returnTo);
    }
    const user = await this.#user(tokens.value.accessToken);
    if (user === void 0) {
      return this.#failed("github", input, pending.returnTo);
    }
    const now = this.#now();
    this.#deps.store.put({
      userId: input.userId,
      githubId: user.id,
      login: user.login,
      ...user.avatar !== void 0 && { avatar: user.avatar },
      ...this.#sealed(key, input.userId, tokens.value),
      state: "active",
      createdAt: now,
      lastUsedAt: now,
      githubApp: githubApp.name
    });
    this.#forgetCanWrite(input.userId);
    this.#log("info", "github.signin.done", "a person signed in to GitHub", {
      user: input.userId,
      app: input.app,
      login: user.login
    });
    return { ok: true, returnTo: pending.returnTo, login: user.login };
  }
  /** The person's sign-in as an app may show it, and their write permission on `repo`. */
  /** Whether the bot lets people approve through it (`user-auth.actions`). */
  get approves() {
    return this.#deps.config.actions.includes("approve");
  }
  /** A person's link as stored (no token): its login and state; undefined when there is none. */
  linkOf(userId) {
    const row = this.#deps.store.get(userId);
    return row === void 0 ? void 0 : { login: row.login, state: row.state };
  }
  async me(userId, repo) {
    const row = this.#deps.store.get(userId);
    if (row === void 0 || row.state === "pending") {
      return { signedIn: false };
    }
    const shown = { login: row.login, ...row.avatar !== void 0 && { avatar: row.avatar } };
    if (row.state === "expired") {
      return { signedIn: false, expired: true, ...shown };
    }
    const token = await this.token(userId);
    if (token === void 0) {
      const now = this.#deps.store.get(userId);
      return now?.state === "expired" ? { signedIn: false, expired: true, ...shown } : { signedIn: false };
    }
    return { signedIn: true, ...shown, canWrite: await this.#canWriteTo(userId, repo, token) };
  }
  /**
   * The person's access token, refreshed first when it is due (under a
   * per-person lock); undefined when not signed in, expired or unreadable.
   * Phase 2's write actions use it.
   */
  async token(userId) {
    const running = this.#refreshing.get(userId);
    if (running !== void 0) {
      return running;
    }
    const row = this.#deps.store.get(userId);
    if (row === void 0 || row.state !== "active") {
      return void 0;
    }
    const key = await this.#keyBuffer();
    if (key === void 0) {
      return void 0;
    }
    const started = this.#refreshing.get(userId);
    if (started !== void 0) {
      return started;
    }
    const current = this.#deps.store.get(userId);
    if (current === void 0 || current.state !== "active") {
      return void 0;
    }
    const access2 = this.#open(key, userId, current.accessToken);
    if (access2 === void 0) {
      return void 0;
    }
    const now = this.#now();
    if (current.accessExpiresAt === void 0 || current.accessExpiresAt - now > REFRESH_AHEAD_MS) {
      this.#deps.store.touch(userId, now);
      return access2;
    }
    const refresh = this.#refresh(key, current).finally(() => {
      this.#refreshing.delete(userId);
    });
    this.#refreshing.set(userId, refresh);
    return refresh;
  }
  /**
   * Signs a person out: the link is deleted, and the grant revoked on GitHub
   * (which ends every token of the app for them). The link goes even when
   * GitHub can't be reached; that is logged.
   */
  async signOut(userId, why = "signed-out") {
    const row = this.#deps.store.get(userId);
    if (row === void 0) {
      return false;
    }
    const key = await this.#keyBuffer();
    const access2 = key === void 0 ? void 0 : this.#open(key, userId, row.accessToken);
    this.#deps.store.delete(userId);
    this.#forgetCanWrite(userId);
    const githubApp = this.#appOf(row);
    const secret = githubApp === void 0 ? void 0 : await this.#clientSecret(githubApp);
    let revoked = false;
    if (access2 !== void 0 && githubApp !== void 0 && secret !== void 0) {
      try {
        const response = await this.#fetch(
          new URL(`/applications/${encodeURIComponent(githubApp.clientId)}/grant`, GITHUB_API3),
          {
            method: "DELETE",
            redirect: "error",
            signal: AbortSignal.timeout(TIMEOUT_MS6),
            headers: {
              ...apiHeaders(),
              authorization: `Basic ${Buffer.from(`${githubApp.clientId}:${secret.reveal()}`).toString("base64")}`,
              "content-type": "application/json"
            },
            body: JSON.stringify({ access_token: access2.reveal() })
          }
        );
        await response.body?.cancel().catch(() => void 0);
        revoked = response.status === 204 || response.status === 404;
      } catch (cause) {
        this.#log("warn", "github.signout.unrevoked", "GitHub didn't answer the revocation", {
          user: userId,
          error: cause.name
        });
      }
    }
    this.#log("info", "github.signout", "a person's GitHub sign-in was removed", {
      user: userId,
      why,
      revoked: revoked ? "yes" : "no"
    });
    return true;
  }
  /**
   * Approves pull request `number` of `repo` as the person, at `sha` (the head
   * the page showed), with their own token (section 7 of the design): the bot
   * must allow `approve`; at most WRITE_LIMIT writes a minute per person; the
   * pull request must be open, its head still `sha`, its author not the
   * person, and the person must be able to push. Each attempt by a signed-in
   * person leaves an audit row and a log line, never a token.
   */
  async approve(input) {
    if (!this.#deps.config.actions.includes("approve")) {
      return { ok: false, reason: "not_allowed" };
    }
    const writer = await this.#writer(input.userId);
    if (!writer.ok) {
      return writer;
    }
    const { token, row } = writer;
    const target = `pull/${input.number}@${input.sha}`;
    const done = /* @__PURE__ */ __name((outcome, extra = {}) => {
      this.#deps.store.recordAction({
        at: this.#now(),
        userId: input.userId,
        login: row.login,
        app: input.app,
        repo: input.repo,
        action: "approve",
        target,
        outcome
      });
      this.#log(
        "info",
        "github.action",
        outcome === "approved" ? "a person approved a pull request" : "an approval was refused",
        {
          user: input.userId,
          login: row.login,
          app: input.app,
          repo: input.repo,
          pull: input.number,
          outcome
        }
      );
      return outcome === "approved" ? {
        ok: true,
        login: row.login,
        title: extra.title ?? "",
        ...extra.url !== void 0 && { url: extra.url }
      } : { ok: false, reason: outcome };
    }, "done");
    const [owner = "", name = ""] = input.repo.toLowerCase().split("/");
    const pullPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/pulls/${input.number}`;
    let pull;
    try {
      const response = await this.#fetch(new URL(pullPath, GITHUB_API3), {
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS6),
        headers: { ...apiHeaders(), authorization: `Bearer ${token.reveal()}` }
      });
      if (response.status === 404) {
        await response.body?.cancel().catch(() => void 0);
        return done("not_found");
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => void 0);
        return done("github");
      }
      pull = await response.json();
    } catch {
      return done("github");
    }
    const title = typeof pull.title === "string" ? pull.title.slice(0, 200) : "";
    const url = githubPageUrl(pull.html_url);
    if (pull.state !== "open") {
      return done("closed");
    }
    if (typeof pull.head?.sha !== "string" || pull.head.sha.toLowerCase() !== input.sha) {
      return done("stale_head");
    }
    if (pull.user?.id === row.githubId) {
      return done("own_pr");
    }
    if (!await this.#canWriteTo(input.userId, input.repo, token)) {
      return done("no_permission");
    }
    try {
      const response = await this.#fetch(new URL(`${pullPath}/reviews`, GITHUB_API3), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS6),
        headers: {
          ...apiHeaders(),
          authorization: `Bearer ${token.reveal()}`,
          "content-type": "application/json"
        },
        body: JSON.stringify({ event: "APPROVE", commit_id: input.sha })
      });
      await response.body?.cancel().catch(() => void 0);
      if (response.status !== 200) {
        this.#log("warn", "github.action.refused", "GitHub refused the approval", {
          user: input.userId,
          pull: input.number,
          status: response.status
        });
        return done("github");
      }
    } catch (cause) {
      this.#log("warn", "github.action.refused", "GitHub didn't answer the approval", {
        user: input.userId,
        pull: input.number,
        error: cause.name
      });
      return done("github");
    }
    return done("approved", { title, ...url !== void 0 && { url } });
  }
  /**
   * Comments `body` on issue or pull request `number` of `repo` as the person,
   * with their own token: the bot must allow `comment`, and `body` must equal
   * one of `user-auth.comments` (an empty list turns it off), so a page can
   * only post the answers the owner listed. As approve: at most WRITE_LIMIT
   * writes a minute per person, and the issue must be open; a locked one needs
   * the person's push permission, and GitHub refusing the comment with 403 (the
   * person, or the sign-in App without Issues write) is no_permission. Each
   * attempt by a signed-in person leaves an audit row and a log line, never a
   * token.
   */
  async comment(input) {
    const { actions, comments } = this.#deps.config;
    if (!actions.includes("comment") || comments.length === 0) {
      return { ok: false, reason: "not_allowed" };
    }
    if (!comments.includes(input.body)) {
      return { ok: false, reason: "body_not_allowed" };
    }
    const writer = await this.#writer(input.userId);
    if (!writer.ok) {
      return writer;
    }
    const { token, row } = writer;
    const done = /* @__PURE__ */ __name((outcome, extra = {}) => {
      this.#deps.store.recordAction({
        at: this.#now(),
        userId: input.userId,
        login: row.login,
        app: input.app,
        repo: input.repo,
        action: "comment",
        target: `issue/${input.number}:${input.body}`,
        outcome
      });
      this.#log(
        "info",
        "github.action",
        outcome === "commented" ? "a person commented" : "a comment was refused",
        {
          user: input.userId,
          login: row.login,
          app: input.app,
          repo: input.repo,
          issue: input.number,
          outcome
        }
      );
      return outcome === "commented" ? {
        ok: true,
        login: row.login,
        title: extra.title ?? "",
        ...extra.url !== void 0 && { url: extra.url }
      } : { ok: false, reason: outcome };
    }, "done");
    const [owner = "", name = ""] = input.repo.toLowerCase().split("/");
    const issuePath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${input.number}`;
    let issue;
    try {
      const response = await this.#fetch(new URL(issuePath, GITHUB_API3), {
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS6),
        headers: { ...apiHeaders(), authorization: `Bearer ${token.reveal()}` }
      });
      if (response.status === 404 || response.status === 410) {
        await response.body?.cancel().catch(() => void 0);
        return done("not_found");
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => void 0);
        return done("github");
      }
      issue = await response.json();
    } catch {
      return done("github");
    }
    const title = typeof issue.title === "string" ? issue.title.slice(0, 200) : "";
    const issueUrl = githubPageUrl(issue.html_url);
    if (issue.state !== "open") {
      return done("closed");
    }
    if (issue.locked === true && !await this.#canWriteTo(input.userId, input.repo, token)) {
      return done("no_permission");
    }
    let commentUrl;
    try {
      const response = await this.#fetch(new URL(`${issuePath}/comments`, GITHUB_API3), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS6),
        headers: {
          ...apiHeaders(),
          authorization: `Bearer ${token.reveal()}`,
          "content-type": "application/json"
        },
        body: JSON.stringify({ body: input.body })
      });
      if (response.status !== 201) {
        await response.body?.cancel().catch(() => void 0);
        this.#log("warn", "github.action.refused", "GitHub refused the comment", {
          user: input.userId,
          issue: input.number,
          status: response.status
        });
        return done(response.status === 403 ? "no_permission" : "github");
      }
      const posted = await response.json().catch(() => ({}));
      commentUrl = githubPageUrl(posted.html_url);
    } catch (cause) {
      this.#log("warn", "github.action.refused", "GitHub didn't answer the comment", {
        user: input.userId,
        issue: input.number,
        error: cause.name
      });
      return done("github");
    }
    const url = commentUrl ?? issueUrl;
    return done("commented", { title, ...url !== void 0 && { url } });
  }
  /**
   * A write's slot (WRITE_LIMIT a minute per person) and the person's token;
   * rate_limited, expired or not_signed_in when there is none. Only a
   * signed-in person takes a slot.
   */
  async #writer(userId) {
    const now = this.#now();
    const recent = (this.#writes.get(userId) ?? []).filter((at) => now - at < WRITE_LIMIT.windowMs);
    if (recent.length >= WRITE_LIMIT.count) {
      this.#writes.set(userId, recent);
      const oldest = recent[0] ?? now;
      return {
        ok: false,
        reason: "rate_limited",
        retryAfter: Math.max(1, Math.ceil((oldest + WRITE_LIMIT.windowMs - now) / 1e3))
      };
    }
    const token = await this.token(userId);
    const row = this.#deps.store.get(userId);
    if (token === void 0 || row === void 0) {
      return { ok: false, reason: row?.state === "expired" ? "expired" : "not_signed_in" };
    }
    recent.push(now);
    this.#writes.set(userId, recent);
    return { ok: true, token, row };
  }
  /** Signs out everyone who no longer has access to the bot. */
  async forgetWithoutAccess(hasAccess) {
    for (const userId of this.#deps.store.userIds()) {
      if (!hasAccess(userId)) {
        await this.signOut(userId, "lost-access");
      }
    }
  }
  async #refresh(key, row) {
    const now = this.#now();
    const refresh = row.refreshToken === void 0 ? void 0 : this.#open(key, row.userId, row.refreshToken);
    if (refresh === void 0 || row.refreshExpiresAt !== void 0 && row.refreshExpiresAt <= now) {
      this.#expire(row.userId, "the refresh token ran out");
      return void 0;
    }
    const githubApp = this.#appOf(row);
    if (githubApp === void 0) {
      this.#expire(row.userId, "the GitHub App they signed in through is no longer configured");
      return void 0;
    }
    const secret = await this.#clientSecret(githubApp);
    if (secret === void 0) {
      return void 0;
    }
    const tokens = await this.#exchange(
      {
        client_id: githubApp.clientId,
        client_secret: secret.reveal(),
        grant_type: "refresh_token",
        refresh_token: refresh.reveal()
      },
      "refresh"
    );
    if (!tokens.ok) {
      if (tokens.refused) {
        this.#expire(row.userId, "GitHub refused the refresh token");
      }
      return void 0;
    }
    this.#deps.store.put({
      ...row,
      ...this.#sealed(key, row.userId, {
        ...tokens.value,
        // GitHub always returns a new refresh token; keep the old one only if it didn't.
        ...tokens.value.refreshToken === void 0 && { refreshToken: refresh }
      }),
      lastUsedAt: now
    });
    this.#log("info", "github.token.refreshed", "a person's GitHub token was refreshed", {
      user: row.userId
    });
    return tokens.value.accessToken;
  }
  #expire(userId, text4) {
    this.#deps.store.setState(userId, "expired");
    this.#forgetCanWrite(userId);
    this.#log("info", "github.signin.expired", text4, { user: userId });
  }
  async #canWriteTo(userId, repo, token) {
    const cacheKey = `${userId}:${repo.toLowerCase()}`;
    const now = this.#now();
    const cached = this.#canWrite.get(cacheKey);
    if (cached !== void 0 && now - cached.at < CAN_WRITE_TTL_MS) {
      return cached.value;
    }
    const [owner = "", name = ""] = repo.toLowerCase().split("/");
    try {
      const response = await this.#fetch(
        new URL(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, GITHUB_API3),
        {
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS6),
          headers: { ...apiHeaders(), authorization: `Bearer ${token.reveal()}` }
        }
      );
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => void 0);
        const value3 = false;
        this.#canWrite.set(cacheKey, { value: value3, at: now });
        return value3;
      }
      const body = await response.json();
      const value2 = body.permissions?.push === true;
      this.#canWrite.set(cacheKey, { value: value2, at: now });
      return value2;
    } catch {
      return false;
    }
  }
  #forgetCanWrite(userId) {
    for (const key of [...this.#canWrite.keys()]) {
      if (key.startsWith(`${userId}:`)) {
        this.#canWrite.delete(key);
      }
    }
  }
  /** GitHub's token endpoint: a code or a refresh token for a pair of tokens. */
  async #exchange(form, kind) {
    let response;
    try {
      response = await this.#fetch(new URL("/login/oauth/access_token", GITHUB_WEB), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS6),
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
          "user-agent": "teleclaude"
        },
        body: new URLSearchParams(form).toString()
      });
    } catch (cause) {
      this.#log("warn", "github.token.failed", `GitHub didn't answer the ${kind} exchange`, {
        error: cause.name
      });
      return { ok: false, refused: false };
    }
    let body;
    try {
      body = await response.json();
    } catch {
      body = void 0;
    }
    const now = this.#now();
    const access2 = body?.access_token;
    if (response.status !== 200 || typeof access2 !== "string" || access2 === "" || /\s/.test(access2)) {
      const code2 = typeof body?.error === "string" ? body.error : `status ${response.status}`;
      this.#log("warn", "github.token.refused", `GitHub refused the ${kind} exchange`, {
        error: code2.slice(0, 64)
      });
      return {
        ok: false,
        refused: response.status === 200 && typeof body?.error === "string"
      };
    }
    const seconds = /* @__PURE__ */ __name((value2) => typeof value2 === "number" && Number.isFinite(value2) && value2 > 0 ? value2 * 1e3 : void 0, "seconds");
    const accessIn = seconds(body?.expires_in);
    const refreshIn = seconds(body?.refresh_token_expires_in);
    const refresh = body?.refresh_token;
    return {
      ok: true,
      value: {
        accessToken: new Secret(access2),
        ...accessIn !== void 0 && { accessExpiresAt: now + accessIn },
        ...typeof refresh === "string" && refresh !== "" && { refreshToken: new Secret(refresh) },
        ...refreshIn !== void 0 && { refreshExpiresAt: now + refreshIn }
      }
    };
  }
  async #user(token) {
    try {
      const response = await this.#fetch(new URL("/user", GITHUB_API3), {
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS6),
        headers: { ...apiHeaders(), authorization: `Bearer ${token.reveal()}` }
      });
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => void 0);
        this.#log("warn", "github.user.failed", "GitHub didn't tell who signed in", {
          status: response.status
        });
        return void 0;
      }
      const body = await response.json();
      if (typeof body.id !== "number" || typeof body.login !== "string" || !/^[A-Za-z0-9-]{1,39}$/.test(body.login)) {
        return void 0;
      }
      const avatar = typeof body.avatar_url === "string" && body.avatar_url.startsWith("https://") ? body.avatar_url : void 0;
      return { id: body.id, login: body.login, ...avatar !== void 0 && { avatar } };
    } catch (cause) {
      this.#log("warn", "github.user.failed", "GitHub didn't answer", {
        error: cause.name
      });
      return void 0;
    }
  }
  #take(state) {
    this.#prune();
    const pending = this.#pending.get(state);
    this.#pending.delete(state);
    return pending;
  }
  #prune() {
    const now = this.#now();
    for (const [state, entry] of this.#pending) {
      if (entry.expiresAt <= now) {
        this.#pending.delete(state);
      }
    }
  }
  #failed(reason, input, returnTo) {
    this.#log("info", "github.signin.failed", `a GitHub sign-in didn't complete: ${reason}`, {
      user: input.userId,
      app: input.app,
      reason
    });
    return { ok: false, reason, ...returnTo !== void 0 && { returnTo } };
  }
  /** Encrypts a token pair for the store. */
  #sealed(key, userId, tokens) {
    return {
      accessToken: seal(key, userId, tokens.accessToken),
      ...tokens.accessExpiresAt !== void 0 && { accessExpiresAt: tokens.accessExpiresAt },
      ...tokens.refreshToken !== void 0 && {
        refreshToken: seal(key, userId, tokens.refreshToken)
      },
      ...tokens.refreshExpiresAt !== void 0 && { refreshExpiresAt: tokens.refreshExpiresAt }
    };
  }
  /** Decrypts a stored token; a link that doesn't open (another key) is dropped. */
  #open(key, userId, sealed) {
    const opened = open2(key, userId, sealed);
    if (opened === void 0) {
      this.#deps.store.delete(userId);
      this.#forgetCanWrite(userId);
      this.#log(
        "warn",
        "github.signin.unreadable",
        "a stored GitHub sign-in couldn't be decrypted; dropped",
        {
          user: userId
        }
      );
    }
    return opened;
  }
  /** The sign-in App of that name, if it is still one of the bot's. */
  #appNamed(name) {
    return this.#deps.config.apps.find((app) => app.name === name);
  }
  /**
   * The App a stored link was made through. Links from before Apps had names
   * carry none: they were made through the bot's one sign-in App, the first.
   */
  #appOf(row) {
    return row.githubApp === void 0 ? this.#deps.config.apps[0] : this.#appNamed(row.githubApp);
  }
  async #clientSecret(app) {
    const now = this.#now();
    const cached = this.#secrets.get(app.name);
    if (cached !== void 0 && now - cached.at < SECRET_REREAD_MS) {
      return cached.value;
    }
    try {
      const raw = (await (this.#deps.readFile ?? readFile8)(app.clientSecretFile)).toString("utf8").trim();
      if (raw === "" || /\s/.test(raw)) {
        throw Object.assign(new Error("empty"), { name: "Empty" });
      }
      const value2 = new Secret(raw);
      this.#secrets.set(app.name, { value: value2, at: now });
      return value2;
    } catch (cause) {
      this.#log("warn", "github.secret.failed", "the GitHub App's client secret couldn't be read", {
        error: cause.name,
        app: app.name
      });
      return void 0;
    }
  }
  /** The encryption key, read once; created (mode 600) when the file doesn't exist. */
  #keyBuffer() {
    this.#key ??= this.#loadKey().then((key) => {
      if (key === void 0) {
        this.#key = void 0;
      }
      return key;
    });
    return this.#key;
  }
  async #loadKey() {
    const file = this.#deps.config.keyFile;
    const read = this.#deps.readFile ?? readFile8;
    try {
      const key2 = await read(file);
      if (key2.length !== KEY_BYTES) {
        this.#log("warn", "github.key.failed", `the key file must hold ${KEY_BYTES} bytes`, {});
        return void 0;
      }
      return key2;
    } catch (cause) {
      if (cause.code !== "ENOENT") {
        this.#log("warn", "github.key.failed", "the key file couldn't be read", {
          error: cause.name
        });
        return void 0;
      }
    }
    const key = randomBytes6(KEY_BYTES);
    try {
      await (this.#deps.createKeyFile ?? createKeyFile)(file, key);
    } catch (cause) {
      this.#log("warn", "github.key.failed", "the key file couldn't be created", {
        error: cause.name
      });
      return void 0;
    }
    if (this.#deps.store.userIds().length > 0) {
      this.#deps.store.clear();
      this.#log("warn", "github.key.created", "a new key: stored GitHub sign-ins were dropped", {});
    } else {
      this.#log("info", "github.key.created", "created the key for GitHub sign-ins", {});
    }
    return key;
  }
  #log(level, event, text4, attributes) {
    this.#deps.log?.(level, event, text4, attributes);
  }
};
function githubPageUrl(value2) {
  return typeof value2 === "string" && value2.startsWith(`${GITHUB_WEB}/`) ? value2 : void 0;
}
__name(githubPageUrl, "githubPageUrl");
function apiHeaders() {
  return {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "teleclaude"
  };
}
__name(apiHeaders, "apiHeaders");
function sameText(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual2(left, right);
}
__name(sameText, "sameText");
function seal(key, userId, value2) {
  const nonce = randomBytes6(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(`github-user:${userId}`));
  const data = Buffer.concat([cipher.update(value2.reveal(), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString("base64url");
}
__name(seal, "seal");
function open2(key, userId, sealed) {
  try {
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length < 29) {
      return void 0;
    }
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(`github-user:${userId}`));
    decipher.setAuthTag(raw.subarray(12, 28));
    const text4 = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString(
      "utf8"
    );
    return new Secret(text4);
  } catch {
    return void 0;
  }
}
__name(open2, "open");
async function createKeyFile(file, key) {
  await mkdir2(path7.dirname(file), { recursive: true, mode: 448 });
  await writeFile(file, key, { mode: 384, flag: "wx" });
}
__name(createKeyFile, "createKeyFile");

// extensions/github/index.ts
var SWEEP_MS = 10 * 6e4;
function githubExtension(options = {}, handle = {}) {
  let watch;
  let creator;
  let usersDb;
  let sweep;
  return defineExtension({
    name: "github",
    description: "GitHub repository watches and webhooks, Mini App routes, sign-ins and Approve buttons.",
    parseConfig: parseGithubSection,
    coreSettings: GITHUB_CORE_SETTINGS,
    activate: /* @__PURE__ */ __name(async (sdk) => {
      const botName = sdk.bot.displayName ?? sdk.bot.name;
      let config = sdk.config;
      let existing;
      const openUsers = /* @__PURE__ */ __name(() => {
        if (usersDb === void 0) {
          usersDb = new DatabaseSync(sdk.dataPath("users.sqlite"));
          usersDb.exec(GITHUB_USERS_SCHEMA);
        }
        return usersDb;
      }, "openUsers");
      const handedOver = sdk.handoff.read();
      if (handedOver !== void 0) {
        try {
          const counts = importHandoff(handedOver, sdk.storage, openUsers);
          sdk.handoff.remove();
          sdk.log.info("github.handoff_imported", "took over GitHub data from the bot's store", {
            ...counts
          });
        } catch (error) {
          sdk.log.warn(
            "github.handoff_failed",
            "could not import GitHub data from the bot's store",
            {
              error: error.message
            }
          );
        }
      }
      let source;
      let access2 = config.access;
      const logAt = /* @__PURE__ */ __name((event, text4, attributes) => {
        if (event.endsWith(".failed")) {
          sdk.log.warn(event, text4, attributes);
        } else {
          sdk.log.debug(event, text4, attributes);
        }
      }, "logAt");
      if (!hasGithubAccess(access2)) {
        sdk.log.info("github.no_access", NO_GITHUB_ACCESS, {});
      }
      const proxy = new GithubProxy({
        config: access2,
        ...options.fetch !== void 0 && { fetch: options.fetch },
        ...options.env !== void 0 && { env: options.env },
        log: logAt,
        appToken: /* @__PURE__ */ __name(async (repo) => (await tokens.token(repo)).token, "appToken")
      });
      const tokens = new SessionTokens({
        apps: config.apps,
        repos: access2.repos,
        ownToken: /* @__PURE__ */ __name(() => proxy.ownToken(), "ownToken"),
        ...access2.token !== void 0 && { ownSource: configuredSource(access2.token) },
        ...options.fetch !== void 0 && { fetch: options.fetch },
        ...options.now !== void 0 && { now: options.now },
        ...options.readKey !== void 0 && { readKey: options.readKey },
        log: logAt
      });
      handle.tokens = tokens;
      registerTokenTool(sdk, tokens);
      void tokens.checkCoverage();
      registerSpawnMethods(
        sdk,
        () => access2.repos,
        () => access2.slug ?? {},
        options,
        (repo) => tokenFor(tokens, repo)
      );
      let users;
      if (access2.userAuth !== void 0) {
        users = new GithubUsers({
          config: access2.userAuth,
          store: new GithubUserStore(openUsers()),
          ...options.fetch !== void 0 && { fetch: options.fetch },
          ...options.now !== void 0 && { now: options.now },
          ...options.readFile !== void 0 && { readFile: options.readFile },
          log: /* @__PURE__ */ __name((level, event, text4, attributes) => sdk.log[level](event, text4, attributes), "log")
        });
        const signedIn = users;
        sweep = setInterval(() => {
          void signedIn.forgetWithoutAccess((userId) => sdk.bot.hasAccess(userId));
        }, SWEEP_MS);
        sweep.unref();
      }
      const approve = new ApproveButtons({
        apps: sdk.apps,
        proxy: /* @__PURE__ */ __name(() => proxy, "proxy"),
        users: /* @__PURE__ */ __name(() => users, "users"),
        storage: sdk.storage,
        ...options.now !== void 0 && { now: options.now },
        warn: /* @__PURE__ */ __name((event, text4, attributes) => sdk.log.warn(event, text4, attributes), "warn")
      });
      Object.assign(handle, { proxy, users, approve });
      const routeDeps = {
        proxy: /* @__PURE__ */ __name(() => proxy, "proxy"),
        users: /* @__PURE__ */ __name(() => users, "users"),
        approve,
        push: sdk.apps.push
      };
      sdk.appRoutes.register(githubReadRoute(routeDeps));
      sdk.appRoutes.register(githubUserRoute(routeDeps));
      sdk.apps.pages.register(callbackPage(botName));
      sdk.apps.pages.register(finishPage(routeDeps));
      const approveRows = /* @__PURE__ */ __name(async (target, link) => {
        const sha = await approve.head(target);
        const id = approve.remember({ ...target, sha });
        const open3 = link ? sdk.apps.directLink(target.app, `pr-${target.pr}`) : void 0;
        return [
          [sdk.buttons.callback(`\u2705 Approve #${target.pr}`, `a:${id}`)],
          ...open3 === void 0 ? [] : [[sdk.buttons.url("Open in app", open3)]]
        ];
      }, "approveRows");
      sdk.buttons.onPress(async (press) => {
        if (press.data.startsWith(USE_PRESS)) {
          return await existing?.press(press) ?? {
            toast: "This question is too old: ask again.",
            alert: true
          };
        }
        const target = press.data.startsWith("a:") ? approve.recall(press.data.slice(2)) : legacyTarget(press.data);
        if (target === void 0) {
          return {
            toast: "This button is too old: open the pull request in the app.",
            alert: true
          };
        }
        const result = await approve.press({ userId: press.user.id, key: press.data, target });
        sdk.log.info("approve.pressed", "an Approve button was pressed", {
          user_id: press.user.id,
          repo: target.repo,
          pr: target.pr,
          outcome: result.outcome
        });
        return {
          toast: result.toast,
          alert: result.alert,
          ...result.signInLink !== void 0 && {
            ephemeral: {
              text: `${result.toast} Then come back and tap Approve again.`,
              buttons: [[sdk.buttons.url(`Open #${target.pr} to sign in`, result.signInLink)]]
            }
          }
        };
      });
      sdk.tools.register({
        name: "post_approve",
        description: "Post a message with a button that approves a GitHub pull request as whoever presses it (twice, to confirm), through their GitHub sign-in in a Mini App with a github-user route for the repository.",
        inputSchema: {
          type: "object",
          properties: {
            chat_id: { type: "integer", description: "The chat to post in." },
            thread_id: { type: "integer", description: "Its forum topic, if any." },
            text: { type: "string", description: "The message." },
            format: { type: "string", enum: ["plain", "markdown", "html"] },
            repo: { type: "string", description: "owner/name" },
            pr: { type: "integer", description: "The pull request's number." },
            app: { type: "string", description: "The app whose GitHub sign-in approves." },
            link: {
              type: "boolean",
              description: 'Also an "Open in app" link under it (default true).'
            }
          },
          required: ["chat_id", "text", "repo", "pr", "app"]
        },
        handle: /* @__PURE__ */ __name(async (input, caller) => {
          const asked = parsePostApprove(input);
          if (typeof asked === "string") {
            return { text: asked, error: true };
          }
          if (!caller.maySendTo(asked.chatId)) {
            return { text: "this bot may not post in that chat", error: true };
          }
          let buttons;
          try {
            buttons = await approveRows(asked.target, asked.link);
          } catch (error) {
            return { text: error.message, error: true };
          }
          const ids = await sdk.telegram.send(asked.chatId, asked.text, {
            ...asked.threadId !== void 0 && { threadId: asked.threadId },
            ...asked.format !== void 0 && { format: asked.format },
            buttons
          });
          return { text: `sent message ${ids.join(", ")} with an Approve button` };
        }, "handle")
      });
      sdk.skills.add(
        "`github_post_approve` posts a message with an Approve button for a pull request: whoever presses it (twice, to confirm) approves it as themselves, through their GitHub sign-in in the app you name (which needs a `github-user` route for the repository; the bot needs `extensions.github.user-auth` with `actions: [approve]`). The pull request's head is read when the message goes out, so a press approves only that commit. Its presses never reach you."
      );
      watch = new GithubWatch({
        config: /* @__PURE__ */ __name(() => config.watch, "config"),
        storage: sdk.storage,
        source: /* @__PURE__ */ __name(() => source, "source"),
        http: options.http ?? fetchGet(),
        log: sdk.log,
        ...options.now !== void 0 && { now: options.now },
        ...options.api !== void 0 && { api: options.api },
        ...options.startDelayMs !== void 0 && { startDelayMs: options.startDelayMs }
      });
      handle.watch = watch;
      const github = watch;
      source = sdk.events.source({
        name: "github",
        watchFor: /* @__PURE__ */ __name((repo, event) => {
          const found = github.watchFor(repo, event);
          return found === void 0 ? void 0 : sourceWatchOf(found, itemOf(event));
        }, "watchFor"),
        values: /* @__PURE__ */ __name((event) => {
          const item = itemOf(event);
          return item === void 0 ? {} : watchValues(item);
        }, "values"),
        buttons: /* @__PURE__ */ __name(async (_watch, event) => {
          const target = watchApproveOf(config.watch, itemOf(event));
          if (target === void 0) {
            return void 0;
          }
          try {
            return await approveRows(target, true);
          } catch (error) {
            sdk.log.warn(
              "watch.approve_button_failed",
              "a watch post went out without its Approve button",
              { repo: target.repo, number: target.pr, error: error.message }
            );
            const open3 = sdk.apps.directLink(target.app, `pr-${target.pr}`);
            return open3 === void 0 ? void 0 : [[sdk.buttons.url("Open in app", open3)]];
          }
        }, "buttons")
      });
      const ownToken = /* @__PURE__ */ __name(async () => {
        try {
          return (await proxy.ownToken())?.reveal();
        } catch {
          return void 0;
        }
      }, "ownToken");
      const githubGet = /* @__PURE__ */ __name(async (apiPath, token) => {
        try {
          const response = await (options.fetch ?? fetch)(new URL(apiPath, GITHUB_API2), {
            redirect: "error",
            signal: AbortSignal.timeout(1e4),
            headers: {
              accept: "application/vnd.github+json",
              "x-github-api-version": "2022-11-28",
              "user-agent": "teleclaude",
              ...token !== void 0 && { authorization: `Bearer ${token}` }
            }
          });
          return response.ok ? await response.json() : void 0;
        } catch {
          return void 0;
        }
      }, "githubGet");
      creator = new AppCreator({
        log: sdk.log,
        botName,
        ...sdk.bot.config !== void 0 && { config: sdk.bot.config },
        ...sdk.bot.publicUrl !== void 0 && { publicUrl: sdk.bot.publicUrl },
        repos: /* @__PURE__ */ __name(() => access2.repos, "repos"),
        apps: /* @__PURE__ */ __name(() => config.apps.map((app) => app.name), "apps"),
        appUrl: /* @__PURE__ */ __name((appId) => sdk.apps.get(appId)?.url, "appUrl"),
        dataPath: sdk.dataPath,
        owner: {
          send: /* @__PURE__ */ __name((text4, buttons) => sdk.telegram.owner(text4, buttons === void 0 ? {} : { buttons }), "send"),
          file: /* @__PURE__ */ __name((file, caption) => sdk.telegram.ownerFile(file, caption), "file"),
          takeDocument: /* @__PURE__ */ __name((claim) => sdk.telegram.takeOwnerDocument(claim), "takeDocument"),
          url: /* @__PURE__ */ __name((text4, url) => sdk.buttons.url(text4, url), "url")
        },
        // A repository's id for the install link: with an App's token on it, the bot's, or none.
        repoId: /* @__PURE__ */ __name(async (repo) => {
          const token = await tokenFor(tokens, repo) ?? await ownToken();
          const answer = await githubGet(`/repos/${repo}`, token);
          const id = answer?.id;
          return typeof id === "number" && Number.isSafeInteger(id) ? id : void 0;
        }, "repoId"),
        // A new App goes live by reloading the config, and is checked through the bot's own tokens.
        reload: /* @__PURE__ */ __name(() => sdk.bot.reloadConfig(), "reload"),
        sessionToken: /* @__PURE__ */ __name(async (app, repo) => {
          const token = await tokens.token(repo, app);
          if (token.as.kind !== "app") {
            throw new Error(token.note ?? "it gave the bot's own token, not the App's");
          }
        }, "sessionToken"),
        ...options.fetch !== void 0 && { fetch: options.fetch },
        ...options.now !== void 0 && { now: options.now },
        ...options.hasBrowser !== void 0 && { hasBrowser: options.hasBrowser },
        ...options.keyDir !== void 0 && { keyDir: options.keyDir }
      });
      handle.creator = creator;
      const made = creator;
      const botConfig = sdk.bot.config;
      existing = new ExistingApps({
        creator,
        secretLink: /* @__PURE__ */ __name((link, received) => sdk.links.secret(link, received), "secretLink"),
        owner: {
          id: sdk.bot.ownerId,
          send: /* @__PURE__ */ __name((text4, buttons) => sdk.telegram.owner(text4, buttons === void 0 ? {} : { buttons }), "send")
        },
        buttons: { callback: sdk.buttons.callback, url: sdk.buttons.url },
        log: sdk.log,
        ...options.fetch !== void 0 && { fetch: options.fetch }
      });
      handle.existing = existing;
      registerExistingApp(sdk, existing);
      registerAppCreation(sdk, creator, {
        existing,
        bot: sdk.bot.name,
        creator,
        setup: /* @__PURE__ */ __name(async () => botConfig === void 0 ? void 0 : readBotSetup(botConfig.file, botConfig.section), "setup"),
        checkName: /* @__PURE__ */ __name((name, owner) => checkAppName(name, owner, {
          configured: /* @__PURE__ */ __name(async () => [
            ...config.apps.map((app) => app.name),
            ...botConfig === void 0 ? [] : await configuredAppNames(botConfig.file, botConfig.section)
          ], "configured"),
          keyDir: made.keyDir ?? sdk.dataPath("keys"),
          token: ownToken,
          ...options.fetch !== void 0 && { fetch: options.fetch }
        }), "checkName"),
        ownerLogin: /* @__PURE__ */ __name(() => {
          const link = users?.linkOf(sdk.bot.ownerId);
          return link?.state === "active" ? link.login : void 0;
        }, "ownerLogin"),
        ownerOrgs: /* @__PURE__ */ __name(async () => {
          const token = await users?.token(sdk.bot.ownerId);
          if (token === void 0) {
            return [];
          }
          const orgs = await githubGet("/user/orgs?per_page=100", token.reveal());
          return Array.isArray(orgs) ? orgs.flatMap((org) => {
            const login = org?.login;
            return typeof login === "string" ? [login] : [];
          }) : [];
        }, "ownerOrgs"),
        isOrganization: /* @__PURE__ */ __name(async (login) => {
          const account = await githubGet(
            `/users/${encodeURIComponent(login)}`,
            await ownToken()
          );
          return typeof account?.type === "string" ? account.type === "Organization" : void 0;
        }, "isOrganization"),
        miniApps: /* @__PURE__ */ __name(() => sdk.apps.list().filter((app) => !app.discarded).map((app) => ({ id: app.id, title: app.title })), "miniApps")
      });
      registerTokenLink(sdk, {
        current: /* @__PURE__ */ __name(() => access2.token === void 0 ? void 0 : configuredSource(access2.token), "current"),
        taken: /* @__PURE__ */ __name(async () => {
          proxy.update(access2);
          const token = await ownToken();
          if (token === void 0) {
            return "but its token couldn't be read (see the extension's status)";
          }
          const user = await githubGet("/user", token);
          return typeof user?.login === "string" ? `GitHub knows it as @${user.login}` : "GitHub didn't say whose it is (a token of an App's, or GitHub refused it)";
        }, "taken")
      });
      registerSettingsTools(sdk, { config: /* @__PURE__ */ __name(() => config, "config") });
      sdk.bot.onRestarted((restarted) => {
        const app = restarted.data?.app;
        sdk.log.info("github.app_create.restarted", "the switchboard is back after a new App", {
          ...typeof app === "string" && { app }
        });
      });
      const webhook = new GithubWebhook({
        config: config.webhook,
        apps: config.apps,
        log: sdk.log,
        onDelivery: /* @__PURE__ */ __name((event, payload) => github.handleWebhook(event, payload), "onDelivery"),
        onInstallation: /* @__PURE__ */ __name((event, payload) => {
          made.installationEvent(event, payload);
          void handle.tokens?.installationsChanged();
        }, "onInstallation"),
        ...options.now !== void 0 && { now: options.now }
      });
      handle.webhook = webhook;
      await webhook.loadSecret();
      sdk.onConfigChanged(async (next) => {
        const restart = [];
        const before = access2.userAuth;
        const after = next.access.userAuth;
        if (before === void 0 !== (after === void 0)) {
          restart.push("user-auth turned on or off");
        } else if (after !== void 0 && users?.update(after) === false) {
          restart.push("user-auth's key file");
        }
        const had = hasGithubAccess(access2);
        proxy.update(next.access);
        tokens.update({
          apps: next.apps,
          repos: next.access.repos,
          ...next.access.token !== void 0 && {
            ownSource: configuredSource(next.access.token)
          }
        });
        access2 = next.access;
        config = next;
        await webhook.update(config.webhook, next.apps);
        void tokens.checkCoverage();
        const has = hasGithubAccess(access2);
        if (had !== has) {
          sdk.log.info(
            "github.access_changed",
            has ? "the extension has GitHub access now" : NO_GITHUB_ACCESS,
            {}
          );
        }
        sdk.log.info("github.reconfigured", "took the reloaded config", {
          apps: config.apps.length,
          restart: restart.length
        });
        return { restart };
      });
      sdk.endpoints.register(webhook.endpoint());
      for (const endpoint of creator.endpoints()) {
        sdk.endpoints.register(endpoint);
      }
      sdk.status(() => ({
        ok: true,
        lines: [
          ...config.webhook !== void 0 ? [webhook.describe()] : [],
          ...github.describe(),
          tokens.describe()
        ]
      }));
      watch.start();
    }, "activate"),
    deactivate: /* @__PURE__ */ __name(() => {
      watch?.stop();
      creator?.stop();
      if (sweep !== void 0) {
        clearInterval(sweep);
      }
      usersDb?.close();
    }, "deactivate")
  });
}
__name(githubExtension, "githubExtension");
async function tokenFor(tokens, repo) {
  try {
    return (await tokens.token(repo)).token.reveal();
  } catch {
    return void 0;
  }
}
__name(tokenFor, "tokenFor");
function registerSpawnMethods(sdk, repos2, slug, options, token) {
  const items = new OpenItems({
    http: options.http ?? fetchGet(),
    token,
    log: sdk.log,
    ...options.now !== void 0 && { now: options.now },
    ...options.api !== void 0 && { api: options.api }
  });
  const allowed = /* @__PURE__ */ __name((repo) => {
    if (!repos2().includes(repo)) {
      throw new Error(`${repo} is not in the bot's extensions.github.repos`);
    }
  }, "allowed");
  const openItems = /* @__PURE__ */ __name(async (input) => {
    const asked = parseOpenItemsInput(input);
    allowed(asked.repo);
    return items.page(asked.repo, asked.kind, asked.offset, asked.limit);
  }, "openItems");
  sdk.methods.register("open-items", openItems);
  sdk.apps.methods.register("open-items", openItems);
  sdk.methods.register("issue-branch", async (input) => {
    const asked = parseIssueBranchInput(input);
    allowed(asked.repo);
    return issueBranchOf(
      {
        items,
        storage: sdk.storage,
        slug: slug(),
        ask: /* @__PURE__ */ __name((request) => sdk.helpers.ask(request), "ask"),
        log: sdk.log
      },
      asked.repo,
      asked.number
    );
  });
  return items;
}
__name(registerSpawnMethods, "registerSpawnMethods");
var TOKEN_SKILL = [
  "`github_token` gives you a GitHub token, so you can push and open pull requests without keys of your own: an installation token of one of the bot's GitHub Apps (you then act as that App's bot), or, on a bot without Apps, the bot's configured token (token-env, token-file or token-command; whose it is depends on what the owner configured). With Apps, name the repository (`repo: owner/name`). The App is chosen in this order: the App of your roles (a role's `github-app` in the bot's config, the first installed on the repository), else the bot's default App for the repository (the first of its Apps installed there); the answer says which App and why. The owner's own sessions may name another (`app: <name>`); a sandbox session never can. `teleclaude git-credential` and `teleclaude github-token` choose the same way (and take `--app=<name>`). Use the token as `GH_TOKEN` for one command (`GH_TOKEN=<token> gh pr create ...`); never write it into files, commits, logs or messages.",
  "For git, let it ask teleclaude itself, once per clone (the session must stay attached to the bot):",
  "```sh\ngit config credential.https://github.com.helper '!teleclaude git-credential --bot=<bot>'\ngit config credential.https://github.com.useHttpPath true\n```",
  "and for gh, `GH_TOKEN=\"$(teleclaude github-token --bot=<bot> --repo=owner/name)\" gh ...`. They ask as the session whose shell runs them (`CLAUDE_CODE_SESSION_ID`), so they get the App of that session's roles. Without `teleclaude` on PATH, the plugin's `bin/teleclaude` works the same."
].join("\n\n");
function roleAppsOf(roles2, held) {
  return held.flatMap((role) => {
    const app = roles2.find((entry) => entry.name === role)?.githubApp;
    return app === void 0 ? [] : [{ role, app }];
  });
}
__name(roleAppsOf, "roleAppsOf");
function registerTokenTool(sdk, tokens) {
  sdk.tools.register({
    name: "token",
    description: "A GitHub token for this session, to push and open pull requests without keys of its own: an installation token of one of the bot's GitHub Apps for the repository (then it acts as that App's bot), or, on a bot without Apps, the bot's configured token (token-env, token-file or token-command). The App is your roles' App (a role's github-app), else the bot's default App for the repository; the answer says which and why. The owner's own sessions may name another with `app`.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "owner/name: the repository (needed when the bot uses a GitHub App)."
        },
        app: {
          type: "string",
          description: "The name of the bot's GitHub App to act as (the owner's sessions; a sandbox only one of its roles' Apps). Without it, your roles' App, else the first of the bot's Apps installed on the repository."
        }
      }
    },
    handle: /* @__PURE__ */ __name(async (input, caller) => {
      const asked = parseTokenInput(input);
      if (typeof asked === "string") {
        return { text: asked, error: true };
      }
      if (caller.outside === true && asked.app === void 0) {
        return {
          text: "outside a session, name the App (--app): no session's roles choose it",
          error: true
        };
      }
      let token;
      try {
        token = await tokens.token(asked.repo, {
          ...asked.app !== void 0 && { app: asked.app },
          roles: roleAppsOf(sdk.bot.roles(), caller.roles),
          ...caller.sandbox === true && { sandbox: true }
        });
      } catch (error) {
        if (error instanceof TokenRefusal) {
          return { text: error.message, error: true };
        }
        throw error;
      }
      sdk.log.info("session_token.given", "a session got a GitHub token", {
        kind: token.as.kind,
        ...token.as.kind === "app" && { app: token.as.app },
        ...asked.repo !== void 0 && { repo: asked.repo.toLowerCase() },
        ...caller.name !== void 0 && { session: caller.name }
      });
      return {
        text: describeToken(token, asked.repo?.toLowerCase()),
        data: {
          token: token.token.reveal(),
          ...token.expiresAt !== void 0 && { expiresAt: token.expiresAt },
          as: token.as.kind === "app" ? { app: token.as.app } : { configured: token.as.source ?? "token" },
          ...token.why !== void 0 && { why: token.why },
          ...token.note !== void 0 && { note: token.note }
        }
      };
    }, "handle")
  });
  sdk.skills.add(TOKEN_SKILL);
}
__name(registerTokenTool, "registerTokenTool");
function parseTokenInput(input) {
  const value2 = input ?? {};
  const unknown = Object.keys(value2).filter((key) => key !== "repo" && key !== "app");
  if (unknown.length > 0) {
    return `unknown field(s) ${unknown.join(", ")}`;
  }
  if (value2.repo !== void 0 && (typeof value2.repo !== "string" || !GITHUB_REPO.test(value2.repo))) {
    return "repo must be owner/name";
  }
  if (value2.app !== void 0 && (typeof value2.app !== "string" || !/^[a-z0-9][a-z0-9-]{0,38}$/.test(value2.app))) {
    return "app must name one of the bot's GitHub Apps";
  }
  return {
    ...typeof value2.repo === "string" && { repo: value2.repo },
    ...typeof value2.app === "string" && { app: value2.app }
  };
}
__name(parseTokenInput, "parseTokenInput");
function legacyTarget(data) {
  const match = /^approve:([a-z][a-z0-9-]{2,39}):([a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100})#([1-9][0-9]{0,9})@([0-9a-f]{40}|[0-9a-f]{64})$/.exec(
    data
  );
  return match === null ? void 0 : {
    app: match[1],
    repo: match[2],
    pr: Number(match[3]),
    sha: match[4]
  };
}
__name(legacyTarget, "legacyTarget");
function parsePostApprove(input) {
  const value2 = input ?? {};
  const known2 = ["chat_id", "thread_id", "text", "format", "repo", "pr", "app", "link"];
  const unknown = Object.keys(value2).filter((key) => !known2.includes(key));
  if (unknown.length > 0) {
    return `unknown field(s) ${unknown.join(", ")}`;
  }
  const integer = /* @__PURE__ */ __name((field) => typeof field === "number" && Number.isSafeInteger(field), "integer");
  if (!integer(value2.chat_id) || value2.chat_id === 0) {
    return "chat_id must be a chat id";
  }
  if (value2.thread_id !== void 0 && !integer(value2.thread_id)) {
    return "thread_id must be a topic id";
  }
  if (typeof value2.text !== "string" || value2.text.trim() === "") {
    return "text must be the message";
  }
  if (value2.format !== void 0 && value2.format !== "plain" && value2.format !== "markdown" && value2.format !== "html") {
    return "format must be plain, markdown or html";
  }
  if (typeof value2.repo !== "string" || !GITHUB_REPO.test(value2.repo)) {
    return "repo must be owner/name";
  }
  if (!integer(value2.pr) || value2.pr < 1) {
    return "pr must be a pull request's number";
  }
  if (typeof value2.app !== "string" || !/^[a-z][a-z0-9-]{2,39}$/.test(value2.app)) {
    return "app must be an app's id";
  }
  if (value2.link !== void 0 && typeof value2.link !== "boolean") {
    return "link must be true or false";
  }
  return {
    chatId: value2.chat_id,
    ...value2.thread_id !== void 0 && { threadId: value2.thread_id },
    text: value2.text,
    ...value2.format !== void 0 && { format: value2.format },
    target: { repo: value2.repo.toLowerCase(), pr: value2.pr, app: value2.app },
    link: value2.link !== false
  };
}
__name(parsePostApprove, "parsePostApprove");
var github_default = githubExtension();
export {
  github_default as default,
  githubExtension,
  parsePostApprove,
  parseTokenInput,
  roleAppsOf
};
//# sourceMappingURL=github.mjs.map
