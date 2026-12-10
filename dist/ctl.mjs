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
    var isMap2 = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === MAP, "isMap");
    var isPair = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === PAIR, "isPair");
    var isScalar = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === SCALAR, "isScalar");
    var isSeq = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === SEQ, "isSeq");
    function isCollection(node) {
      if (node && typeof node === "object")
        switch (node[NODE_TYPE]) {
          case MAP:
          case SEQ:
            return true;
        }
      return false;
    }
    __name(isCollection, "isCollection");
    function isNode(node) {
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
    __name(isNode, "isNode");
    var hasAnchor = /* @__PURE__ */ __name((node) => (isScalar(node) || isCollection(node)) && !!node.anchor, "hasAnchor");
    exports.ALIAS = ALIAS;
    exports.DOC = DOC;
    exports.MAP = MAP;
    exports.NODE_TYPE = NODE_TYPE;
    exports.PAIR = PAIR;
    exports.SCALAR = SCALAR;
    exports.SEQ = SEQ;
    exports.hasAnchor = hasAnchor;
    exports.isAlias = isAlias;
    exports.isCollection = isCollection;
    exports.isDocument = isDocument;
    exports.isMap = isMap2;
    exports.isNode = isNode;
    exports.isPair = isPair;
    exports.isScalar = isScalar;
    exports.isSeq = isSeq;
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
        const map = ctx.schema[identity.MAP].createNode?.(ctx.schema, null, ctx);
        map.items.push(value);
        return map;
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
    function foldFlowLines(text2, indent, mode = "flow", { indentAtStart, lineWidth = 80, minContentWidth = 20, onFold, onOverflow } = {}) {
      if (!lineWidth || lineWidth < 0)
        return text2;
      if (lineWidth < minContentWidth)
        minContentWidth = 0;
      const endStep = Math.max(1 + minContentWidth, 1 + lineWidth - indent.length);
      if (text2.length <= endStep)
        return text2;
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
        i = consumeMoreIndentedLines(text2, i, indent.length);
        if (i !== -1)
          end = i + endStep;
      }
      for (let ch; ch = text2[i += 1]; ) {
        if (mode === FOLD_QUOTED && ch === "\\") {
          escStart = i;
          switch (text2[i + 1]) {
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
            i = consumeMoreIndentedLines(text2, i, indent.length);
          end = i + indent.length + endStep;
          split = void 0;
        } else {
          if (ch === " " && prev && prev !== " " && prev !== "\n" && prev !== "	") {
            const next = text2[i + 1];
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
                ch = text2[i += 1];
                overflow = true;
              }
              const j = i > escEnd + 1 ? i - 2 : escStart - 1;
              if (escapedFolds[j])
                return text2;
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
        return text2;
      if (onFold)
        onFold();
      let res = text2.slice(0, folds[0]);
      for (let i2 = 0; i2 < folds.length; ++i2) {
        const fold = folds[i2];
        const end2 = folds[i2 + 1] || text2.length;
        if (fold === 0)
          res = `
${indent}${text2.slice(0, end2)}`;
        else {
          if (mode === FOLD_QUOTED && escapedFolds[fold])
            res += `${text2[fold]}\\`;
          res += `
${indent}${text2.slice(fold + 1, end2)}`;
        }
      }
      return res;
    }
    __name(foldFlowLines, "foldFlowLines");
    function consumeMoreIndentedLines(text2, i, indent) {
      let end = i;
      let start = i + 1;
      let ch = text2[start];
      while (ch === " " || ch === "	") {
        if (i < start + indent) {
          ch = text2[++i];
        } else {
          do {
            ch = text2[++i];
          } while (ch && ch !== "\n");
          end = i;
          start = i + 1;
          ch = text2[start];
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
    function createStringifyContext(doc, options2) {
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
      }, doc.schema.toStringOptions, options2);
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
    function addMergeToJSMap(ctx, map, value) {
      const source = resolveAliasValue(ctx, value);
      if (identity.isSeq(source))
        for (const it of source.items)
          mergeValue(ctx, map, it);
      else if (Array.isArray(source))
        for (const it of source)
          mergeValue(ctx, map, it);
      else
        mergeValue(ctx, map, source);
    }
    __name(addMergeToJSMap, "addMergeToJSMap");
    function mergeValue(ctx, map, value) {
      const source = resolveAliasValue(ctx, value);
      if (!identity.isMap(source))
        throw new Error("Merge sources must be maps or map aliases");
      const srcMap = source.toJSON(null, ctx, Map);
      for (const [key, value2] of srcMap) {
        if (map instanceof Map) {
          if (!map.has(key))
            map.set(key, value2);
        } else if (map instanceof Set) {
          map.add(key);
        } else if (!Object.prototype.hasOwnProperty.call(map, key)) {
          Object.defineProperty(map, key, {
            value: value2,
            writable: true,
            enumerable: true,
            configurable: true
          });
        }
      }
      return map;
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
    function addPairToJSMap(ctx, map, { key, value }) {
      if (identity.isNode(key) && key.addToJSMap)
        key.addToJSMap(ctx, map, value);
      else if (merge.isMergeKey(ctx, key))
        merge.addMergeToJSMap(ctx, map, value);
      else {
        const jsKey = toJS.toJS(key, "", ctx);
        if (map instanceof Map) {
          map.set(jsKey, toJS.toJS(value, jsKey, ctx));
        } else if (map instanceof Set) {
          map.add(jsKey);
        } else {
          const stringKey = stringifyKey(key, jsKey, ctx);
          const jsValue = toJS.toJS(value, stringKey, ctx);
          if (stringKey in map)
            Object.defineProperty(map, stringKey, {
              value: jsValue,
              writable: true,
              enumerable: true,
              configurable: true
            });
          else
            map[stringKey] = jsValue;
        }
      }
      return map;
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
    function stringifyCollection(collection, ctx, options2) {
      const flow = ctx.inFlow ?? collection.flow;
      const stringify2 = flow ? stringifyFlowCollection : stringifyBlockCollection;
      return stringify2(collection, ctx, options2);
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
    var YAMLMap = class extends Collection.Collection {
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
        const map = new this(schema);
        const add = /* @__PURE__ */ __name((key, value) => {
          if (typeof replacer === "function")
            value = replacer.call(obj, key, value);
          else if (Array.isArray(replacer) && !replacer.includes(key))
            return;
          if (value !== void 0 || keepUndefined)
            map.items.push(Pair.createPair(key, value, ctx));
        }, "add");
        if (obj instanceof Map) {
          for (const [key, value] of obj)
            add(key, value);
        } else if (obj && typeof obj === "object") {
          for (const key of Object.keys(obj))
            add(key, obj[key]);
        }
        if (typeof schema.sortMapEntries === "function") {
          map.items.sort(schema.sortMapEntries);
        }
        return map;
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
        const map = Type ? new Type() : ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
        if (ctx?.onCreate)
          ctx.onCreate(map);
        for (const item of this.items)
          addPairToJSMap.addPairToJSMap(ctx, map, item);
        return map;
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
    exports.YAMLMap = YAMLMap;
    exports.findPair = findPair;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/map.js
var require_map = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/map.js"(exports) {
    "use strict";
    var identity = require_identity();
    var YAMLMap = require_YAMLMap();
    var map = {
      collection: "map",
      default: true,
      nodeClass: YAMLMap.YAMLMap,
      tag: "tag:yaml.org,2002:map",
      resolve(map2, onError) {
        if (!identity.isMap(map2))
          onError("Expected a mapping for this tag");
        return map2;
      },
      createNode: /* @__PURE__ */ __name((schema, obj, ctx) => YAMLMap.YAMLMap.from(schema, obj, ctx), "createNode")
    };
    exports.map = map;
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
    var YAMLSeq = class extends Collection.Collection {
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
    exports.YAMLSeq = YAMLSeq;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/seq.js
var require_seq = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/schema/common/seq.js"(exports) {
    "use strict";
    var identity = require_identity();
    var YAMLSeq = require_YAMLSeq();
    var seq = {
      collection: "seq",
      default: true,
      nodeClass: YAMLSeq.YAMLSeq,
      tag: "tag:yaml.org,2002:seq",
      resolve(seq2, onError) {
        if (!identity.isSeq(seq2))
          onError("Expected a sequence for this tag");
        return seq2;
      },
      createNode: /* @__PURE__ */ __name((schema, obj, ctx) => YAMLSeq.YAMLSeq.from(schema, obj, ctx), "createNode")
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
    var map = require_map();
    var _null = require_null();
    var seq = require_seq();
    var string = require_string();
    var bool = require_bool();
    var float = require_float();
    var int = require_int();
    var schema = [
      map.map,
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
    var map = require_map();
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
    var schema = [map.map, seq.seq].concat(jsonScalars, jsonError);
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
    var YAMLSeq = require_YAMLSeq();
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
      const pairs2 = new YAMLSeq.YAMLSeq(schema);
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
    var YAMLMap = require_YAMLMap();
    var YAMLSeq = require_YAMLSeq();
    var pairs = require_pairs();
    var YAMLOMap = class _YAMLOMap extends YAMLSeq.YAMLSeq {
      static {
        __name(this, "YAMLOMap");
      }
      constructor() {
        super();
        this.add = YAMLMap.YAMLMap.prototype.add.bind(this);
        this.delete = YAMLMap.YAMLMap.prototype.delete.bind(this);
        this.get = YAMLMap.YAMLMap.prototype.get.bind(this);
        this.has = YAMLMap.YAMLMap.prototype.has.bind(this);
        this.set = YAMLMap.YAMLMap.prototype.set.bind(this);
        this.tag = _YAMLOMap.tag;
      }
      /**
       * If `ctx` is given, the return type is actually `Map<unknown, unknown>`,
       * but TypeScript won't allow widening the signature of a child method.
       */
      toJSON(_, ctx) {
        if (!ctx)
          return super.toJSON(_);
        const map = /* @__PURE__ */ new Map();
        if (ctx?.onCreate)
          ctx.onCreate(map);
        for (const pair of this.items) {
          let key, value;
          if (identity.isPair(pair)) {
            key = toJS.toJS(pair.key, "", ctx);
            value = toJS.toJS(pair.value, key, ctx);
          } else {
            key = toJS.toJS(pair, "", ctx);
          }
          if (map.has(key))
            throw new Error("Ordered maps must not include duplicate keys");
          map.set(key, value);
        }
        return map;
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
    var YAMLMap = require_YAMLMap();
    var YAMLSet = class _YAMLSet extends YAMLMap.YAMLMap {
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
        const prev = YAMLMap.findPair(this.items, pair.key);
        if (!prev)
          this.items.push(pair);
      }
      /**
       * If `keepPair` is `true`, returns the Pair matching `key`.
       * Otherwise, returns the value of that Pair's key.
       */
      get(key, keepPair) {
        const pair = YAMLMap.findPair(this.items, key);
        return !keepPair && identity.isPair(pair) ? identity.isScalar(pair.key) ? pair.key.value : pair.key : pair;
      }
      set(key, value) {
        if (typeof value !== "boolean")
          throw new Error(`Expected boolean value for set(key, value) in a YAML set, not ${typeof value}`);
        const prev = YAMLMap.findPair(this.items, key);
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
      resolve(map, onError) {
        if (identity.isMap(map)) {
          if (map.hasAllNullValues(true))
            return Object.assign(new YAMLSet(), map);
          else
            onError("Set items must all have null values");
        } else
          onError("Expected a mapping for this tag");
        return map;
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
    var map = require_map();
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
      map.map,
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
    var map = require_map();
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
      ["failsafe", [map.map, seq.seq, string.string]],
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
      map: map.map,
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
    var map = require_map();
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
        Object.defineProperty(this, identity.MAP, { value: map.map });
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
    function stringifyDocument(doc, options2) {
      const lines = [];
      let hasDirectives = options2.directives === true;
      if (options2.directives !== false && doc.directives) {
        const dir = doc.directives.toString(doc);
        if (dir) {
          lines.push(dir);
          hasDirectives = true;
        } else if (doc.directives.docStart)
          hasDirectives = true;
      }
      if (hasDirectives)
        lines.push("---");
      const ctx = stringify.createStringifyContext(doc, options2);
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
    var Document = class _Document {
      static {
        __name(this, "Document");
      }
      constructor(value, replacer, options2) {
        this.commentBefore = null;
        this.comment = null;
        this.errors = [];
        this.warnings = [];
        Object.defineProperty(this, identity.NODE_TYPE, { value: identity.DOC });
        let _replacer = null;
        if (typeof replacer === "function" || Array.isArray(replacer)) {
          _replacer = replacer;
        } else if (options2 === void 0 && replacer) {
          options2 = replacer;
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
        }, options2);
        this.options = opt;
        let { version } = opt;
        if (options2?._directives) {
          this.directives = options2._directives.atDocument();
          if (this.directives.yaml.explicit)
            version = this.directives.yaml.version;
        } else
          this.directives = new directives.Directives({ version });
        this.setSchema(version, options2);
        this.contents = value === void 0 ? null : this.createNode(value, _replacer, options2);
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
      createNode(value, replacer, options2) {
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
        } else if (options2 === void 0 && replacer) {
          options2 = replacer;
          replacer = void 0;
        }
        const { aliasDuplicateObjects, anchorPrefix, flow, keepUndefined, onTagObj, tag } = options2 ?? {};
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
      createPair(key, value, options2 = {}) {
        const k = this.createNode(key, null, options2);
        const v = this.createNode(value, null, options2);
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
      setSchema(version, options2 = {}) {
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
        if (options2.schema instanceof Object)
          this.schema = options2.schema;
        else if (opt)
          this.schema = new Schema.Schema(Object.assign(opt, options2));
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
      toString(options2 = {}) {
        if (this.errors.length > 0)
          throw new Error("Document with errors cannot be stringified");
        if ("indent" in options2 && (!Number.isInteger(options2.indent) || Number(options2.indent) <= 0)) {
          const s = JSON.stringify(options2.indent);
          throw new Error(`"indent" option must be a positive integer, not ${s}`);
        }
        return stringifyDocument.stringifyDocument(this, options2);
      }
    };
    function assertCollection(contents) {
      if (identity.isCollection(contents))
        return true;
      throw new Error("Expected a YAML collection as document contents");
    }
    __name(assertCollection, "assertCollection");
    exports.Document = Document;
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
    var YAMLMap = require_YAMLMap();
    var resolveProps = require_resolve_props();
    var utilContainsNewline = require_util_contains_newline();
    var utilFlowIndentCheck = require_util_flow_indent_check();
    var utilMapIncludes = require_util_map_includes();
    var startColMsg = "All mapping items must start at the same column";
    function resolveBlockMap({ composeNode, composeEmptyNode }, ctx, bm, onError, tag) {
      const NodeClass = tag?.nodeClass ?? YAMLMap.YAMLMap;
      const map = new NodeClass(ctx.schema);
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
              if (map.comment)
                map.comment += "\n" + keyProps.comment;
              else
                map.comment = keyProps.comment;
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
        if (utilMapIncludes.mapIncludes(ctx, map.items, keyNode))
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
          map.items.push(pair);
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
          map.items.push(pair);
        }
      }
      if (commentEnd && commentEnd < offset)
        onError(commentEnd, "IMPOSSIBLE", "Map comment with trailing content");
      map.range = [bm.offset, offset, commentEnd ?? offset];
      return map;
    }
    __name(resolveBlockMap, "resolveBlockMap");
    exports.resolveBlockMap = resolveBlockMap;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-block-seq.js
var require_resolve_block_seq = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/compose/resolve-block-seq.js"(exports) {
    "use strict";
    var YAMLSeq = require_YAMLSeq();
    var resolveProps = require_resolve_props();
    var utilFlowIndentCheck = require_util_flow_indent_check();
    function resolveBlockSeq({ composeNode, composeEmptyNode }, ctx, bs, onError, tag) {
      const NodeClass = tag?.nodeClass ?? YAMLSeq.YAMLSeq;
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
    var YAMLMap = require_YAMLMap();
    var YAMLSeq = require_YAMLSeq();
    var resolveEnd = require_resolve_end();
    var resolveProps = require_resolve_props();
    var utilContainsNewline = require_util_contains_newline();
    var utilMapIncludes = require_util_map_includes();
    var blockMsg = "Block collections are not allowed within flow collections";
    var isBlock = /* @__PURE__ */ __name((token) => token && (token.type === "block-map" || token.type === "block-seq"), "isBlock");
    function resolveFlowCollection({ composeNode, composeEmptyNode }, ctx, fc, onError, tag) {
      const isMap2 = fc.start.source === "{";
      const fcName = isMap2 ? "flow map" : "flow sequence";
      const NodeClass = tag?.nodeClass ?? (isMap2 ? YAMLMap.YAMLMap : YAMLSeq.YAMLSeq);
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
          if (!isMap2 && ctx.options.strict && utilContainsNewline.containsNewline(key))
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
        if (!isMap2 && !sep && !props.found) {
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
            if (!isMap2 && !props.found && ctx.options.strict) {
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
          if (isMap2) {
            const map = coll;
            if (utilMapIncludes.mapIncludes(ctx, map.items, keyNode))
              onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
            map.items.push(pair);
          } else {
            const map = new YAMLMap.YAMLMap(ctx.schema);
            map.flow = true;
            map.items.push(pair);
            const endRange = (valueNode ?? keyNode).range;
            map.range = [keyNode.range[0], endRange[1], endRange[2]];
            coll.items.push(map);
          }
          offset = valueNode ? valueNode.range[2] : valueProps.end;
        }
      }
      const expectedEnd = isMap2 ? "}" : "]";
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
    var YAMLMap = require_YAMLMap();
    var YAMLSeq = require_YAMLSeq();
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
      if (!tagToken || !tagName || tagName === "!" || tagName === YAMLMap.YAMLMap.tagName && expType === "map" || tagName === YAMLSeq.YAMLSeq.tagName && expType === "seq") {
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
    function composeAlias({ options: options2 }, { offset, source, end }, onError) {
      const alias = new Alias.Alias(source.substring(1));
      if (alias.source === "")
        onError(offset, "BAD_ALIAS", "Alias cannot be an empty string");
      if (alias.source.endsWith(":"))
        onError(offset + source.length - 1, "BAD_ALIAS", "Alias ending in : is ambiguous", true);
      const valueEnd = offset + source.length;
      const re = resolveEnd.resolveEnd(end, valueEnd, options2.strict, onError);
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
    var Document = require_Document();
    var composeNode = require_compose_node();
    var resolveEnd = require_resolve_end();
    var resolveProps = require_resolve_props();
    function composeDoc(options2, directives, { offset, start, value, end }, onError) {
      const opts = Object.assign({ _directives: directives }, options2);
      const doc = new Document.Document(void 0, opts);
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
    var Document = require_Document();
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
      constructor(options2 = {}) {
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
        this.directives = new directives.Directives({ version: options2.version || "1.2" });
        this.options = options2;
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
          const doc = new Document.Document(void 0, opts);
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
    var isCollection = /* @__PURE__ */ __name((token) => !!token && "items" in token, "isCollection");
    var isScalar = /* @__PURE__ */ __name((token) => !!token && (token.type === "scalar" || token.type === "single-quoted-scalar" || token.type === "double-quoted-scalar" || token.type === "block-scalar"), "isScalar");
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
    exports.isCollection = isCollection;
    exports.isScalar = isScalar;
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
    function includesToken(list, type) {
      for (let i = 0; i < list.length; ++i)
        if (list[i].type === type)
          return true;
      return false;
    }
    __name(includesToken, "includesToken");
    function findNonEmptyIndex(list) {
      for (let i = 0; i < list.length; ++i) {
        switch (list[i].type) {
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
          const map = {
            type: "block-map",
            offset: scalar.offset,
            indent: scalar.indent,
            items: [{ start, key: scalar, sep }]
          };
          this.onKeyLine = true;
          this.stack[this.stack.length - 1] = map;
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
      *blockMap(map) {
        const it = map.items[map.items.length - 1];
        switch (this.type) {
          case "newline":
            this.onKeyLine = false;
            if (it.value) {
              const end = "end" in it.value ? it.value.end : void 0;
              const last = Array.isArray(end) ? end[end.length - 1] : void 0;
              if (last?.type === "comment")
                end?.push(this.sourceToken);
              else
                map.items.push({ start: [this.sourceToken] });
            } else if (it.sep) {
              it.sep.push(this.sourceToken);
            } else {
              it.start.push(this.sourceToken);
            }
            return;
          case "space":
          case "comment":
            if (it.value) {
              map.items.push({ start: [this.sourceToken] });
            } else if (it.sep) {
              it.sep.push(this.sourceToken);
            } else {
              if (this.atIndentedComment(it.start, map.indent)) {
                const prev = map.items[map.items.length - 2];
                const end = prev?.value?.end;
                if (Array.isArray(end)) {
                  arrayPushArray(end, it.start);
                  end.push(this.sourceToken);
                  map.items.pop();
                  return;
                }
              }
              it.start.push(this.sourceToken);
            }
            return;
        }
        if (this.indent >= map.indent) {
          const atMapIndent = !this.onKeyLine && this.indent === map.indent;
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
                  if (st.indent > map.indent)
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
                map.items.push({ start });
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
                map.items.push({ start, explicitKey: true });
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
                  map.items.push({ start: [], key: null, sep: [this.sourceToken] });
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
                  map.items.push({ start, key: null, sep: [this.sourceToken] });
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
                map.items.push({ start, key: fs, sep: [] });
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
              const bv = this.startBlockValue(map);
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
                  map.items.push({ start });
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
            const map = {
              type: "block-map",
              offset: fc.offset,
              indent: fc.indent,
              items: [{ start, key: fc, sep }]
            };
            this.onKeyLine = true;
            this.stack[this.stack.length - 1] = map;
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
    var Document = require_Document();
    var errors = require_errors();
    var log = require_log();
    var identity = require_identity();
    var lineCounter = require_line_counter();
    var parser = require_parser();
    function parseOptions(options2) {
      const prettyErrors = options2.prettyErrors !== false;
      const lineCounter$1 = options2.lineCounter || prettyErrors && new lineCounter.LineCounter() || null;
      return { lineCounter: lineCounter$1, prettyErrors };
    }
    __name(parseOptions, "parseOptions");
    function parseAllDocuments(source, options2 = {}) {
      const { lineCounter: lineCounter2, prettyErrors } = parseOptions(options2);
      const parser$1 = new parser.Parser(lineCounter2?.addNewLine);
      const composer$1 = new composer.Composer(options2);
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
    function parseDocument(source, options2 = {}) {
      const { lineCounter: lineCounter2, prettyErrors } = parseOptions(options2);
      const parser$1 = new parser.Parser(lineCounter2?.addNewLine);
      const composer$1 = new composer.Composer(options2);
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
    __name(parseDocument, "parseDocument");
    function parse3(src, reviver, options2) {
      let _reviver = void 0;
      if (typeof reviver === "function") {
        _reviver = reviver;
      } else if (options2 === void 0 && reviver && typeof reviver === "object") {
        options2 = reviver;
      }
      const doc = parseDocument(src, options2);
      if (!doc)
        return null;
      doc.warnings.forEach((warning) => log.warn(doc.options.logLevel, warning));
      if (doc.errors.length > 0) {
        if (doc.options.logLevel !== "silent")
          throw doc.errors[0];
        else
          doc.errors = [];
      }
      return doc.toJS(Object.assign({ reviver: _reviver }, options2));
    }
    __name(parse3, "parse");
    function stringify(value, replacer, options2) {
      let _replacer = null;
      if (typeof replacer === "function" || Array.isArray(replacer)) {
        _replacer = replacer;
      } else if (options2 === void 0 && replacer) {
        options2 = replacer;
      }
      if (typeof options2 === "string")
        options2 = options2.length;
      if (typeof options2 === "number") {
        const indent = Math.round(options2);
        options2 = indent < 1 ? void 0 : indent > 8 ? { indent: 8 } : { indent };
      }
      if (value === void 0) {
        const { keepUndefined } = options2 ?? replacer ?? {};
        if (!keepUndefined)
          return void 0;
      }
      if (identity.isDocument(value) && !_replacer)
        return value.toString(options2);
      return new Document.Document(value, _replacer, options2).toString(options2);
    }
    __name(stringify, "stringify");
    exports.parse = parse3;
    exports.parseAllDocuments = parseAllDocuments;
    exports.parseDocument = parseDocument;
    exports.stringify = stringify;
  }
});

// node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/index.js
var require_dist = __commonJS({
  "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/index.js"(exports) {
    "use strict";
    var composer = require_composer();
    var Document = require_Document();
    var Schema = require_Schema();
    var errors = require_errors();
    var Alias = require_Alias();
    var identity = require_identity();
    var Pair = require_Pair();
    var Scalar = require_Scalar();
    var YAMLMap = require_YAMLMap();
    var YAMLSeq = require_YAMLSeq();
    var cst = require_cst();
    var lexer = require_lexer();
    var lineCounter = require_line_counter();
    var parser = require_parser();
    var publicApi = require_public_api();
    var visit = require_visit();
    exports.Composer = composer.Composer;
    exports.Document = Document.Document;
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
    exports.YAMLMap = YAMLMap.YAMLMap;
    exports.YAMLSeq = YAMLSeq.YAMLSeq;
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

// src/ctl/main.ts
import { homedir as homedir4 } from "node:os";
import path9 from "node:path";
import { parseArgs } from "node:util";

// src/shared/admin.ts
var TOPIC_COLORS = [7322096, 16766590, 13338331, 9367192, 16749490, 16478047];
var MEMBER_PERMISSIONS = [
  "can_send_messages",
  "can_send_audios",
  "can_send_documents",
  "can_send_photos",
  "can_send_videos",
  "can_send_video_notes",
  "can_send_voice_notes",
  "can_send_polls",
  "can_send_other_messages",
  "can_add_web_page_previews",
  "can_change_info",
  "can_invite_users",
  "can_pin_messages",
  "can_manage_topics"
];
var ADMIN_RIGHTS = [
  "is_anonymous",
  "can_manage_chat",
  "can_delete_messages",
  "can_manage_video_chats",
  "can_restrict_members",
  "can_promote_members",
  "can_change_info",
  "can_invite_users",
  "can_post_stories",
  "can_edit_stories",
  "can_delete_stories",
  "can_post_messages",
  "can_edit_messages",
  "can_pin_messages",
  "can_manage_topics"
];
var ACTIONS = {
  "topic-create": { right: "can_manage_topics", privateOk: true },
  // Telegram lets the bot edit, close and reopen topics it created without the right.
  "topic-edit": { privateOk: true },
  "topic-close": {},
  "topic-reopen": {},
  "topic-delete": { right: "can_delete_messages", destructive: true, privateOk: true },
  "topic-unpin-all": { right: "can_pin_messages", privateOk: true },
  "general-edit": { right: "can_manage_topics" },
  "general-close": { right: "can_manage_topics" },
  "general-reopen": { right: "can_manage_topics" },
  "general-hide": { right: "can_manage_topics" },
  "general-unhide": { right: "can_manage_topics" },
  "general-unpin-all": { right: "can_pin_messages" },
  "topic-icons": { read: true, noChat: true },
  "bot-topic-settings": { noChat: true },
  pin: { right: "can_pin_messages" },
  unpin: { right: "can_pin_messages" },
  "unpin-all": { right: "can_pin_messages" },
  // The bot may delete its own messages without the right; Telegram decides.
  "delete-messages": { destructive: true, privateOk: true },
  "invite-create": { right: "can_invite_users" },
  "invite-edit": { right: "can_invite_users" },
  "invite-revoke": { right: "can_invite_users" },
  // Exporting makes a new primary link and revokes the old one.
  "invite-export": { right: "can_invite_users", destructive: true },
  "join-approve": { right: "can_invite_users" },
  "join-decline": { right: "can_invite_users" },
  "set-title": { right: "can_change_info" },
  "set-description": { right: "can_change_info" },
  "set-photo": { right: "can_change_info", destructive: true },
  "delete-photo": { right: "can_change_info", destructive: true },
  "set-permissions": { right: "can_restrict_members", destructive: true },
  ban: { right: "can_restrict_members", destructive: true },
  unban: { right: "can_restrict_members" },
  restrict: { right: "can_restrict_members", destructive: true },
  promote: { right: "can_promote_members", destructive: true },
  admins: { read: true },
  member: { read: true },
  "member-count": { read: true },
  "member-events": { read: true, local: true, privateOk: true },
  "watch-members": { read: true, local: true },
  "unwatch-members": { read: true, local: true },
  // Anything in a chat reaches the model as data; a crafted message could ask it to grant access.
  "grant-access": { noChat: true, local: true, alwaysConfirm: true },
  // A new token, or who may use a bot the owner owns: the owner's call, whatever the policy.
  "managed-token": { noChat: true, local: true, alwaysConfirm: true },
  "managed-access": { noChat: true, local: true, alwaysConfirm: true }
};
var AdminActionError = class extends Error {
  static {
    __name(this, "AdminActionError");
  }
  name = "AdminActionError";
};
function parseAdminAction(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new AdminActionError("action must be an object");
  }
  const r = value;
  const kind = r.kind;
  if (typeof kind !== "string" || !Object.hasOwn(ACTIONS, kind)) {
    throw new AdminActionError(`unknown action kind ${JSON.stringify(kind)}`);
  }
  const int = /* @__PURE__ */ __name((name, min = 1) => {
    const v = r[name];
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min) {
      throw new AdminActionError(`${name} must be an integer of at least ${min}`);
    }
    return v;
  }, "int");
  const optInt = /* @__PURE__ */ __name((name, min = 1) => r[name] === void 0 ? void 0 : int(name, min), "optInt");
  const userId = /* @__PURE__ */ __name(() => {
    const v = r.userId;
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v === 0) {
      throw new AdminActionError("userId must be a Telegram user id");
    }
    return v;
  }, "userId");
  const text2 = /* @__PURE__ */ __name((name, min, max) => {
    const v = r[name];
    if (typeof v !== "string" || v.length < min || v.length > max) {
      throw new AdminActionError(`${name} must be a text of ${min}-${max} characters`);
    }
    return v;
  }, "text");
  const optText = /* @__PURE__ */ __name((name, min, max) => r[name] === void 0 ? void 0 : text2(name, min, max), "optText");
  const optBool = /* @__PURE__ */ __name((name) => {
    const v = r[name];
    if (v === void 0) {
      return void 0;
    }
    if (typeof v !== "boolean") {
      throw new AdminActionError(`${name} must be true or false`);
    }
    return v;
  }, "optBool");
  const rights = /* @__PURE__ */ __name((name, allowed) => {
    const v = r[name];
    if (v === null || typeof v !== "object" || Array.isArray(v)) {
      throw new AdminActionError(`${name} must be a map of rights to true or false`);
    }
    const out = {};
    for (const [key, on] of Object.entries(v)) {
      if (!allowed.includes(key) || typeof on !== "boolean") {
        throw new AdminActionError(
          `${name}: ${key} is not one of ${allowed.join(", ")} (each true or false)`
        );
      }
      out[key] = on;
    }
    return out;
  }, "rights");
  const emoji = /* @__PURE__ */ __name(() => {
    const v = r.iconEmoji;
    if (v === void 0) {
      return void 0;
    }
    if (typeof v !== "string" || !/^\d{0,32}$/.test(v)) {
      throw new AdminActionError("iconEmoji must be a custom emoji id (digits), or empty");
    }
    return v;
  }, "emoji");
  const link = /* @__PURE__ */ __name(() => {
    const v = text2("link", 1, 256);
    if (!/^https:\/\/t\.me\/\S+$/.test(v)) {
      throw new AdminActionError("link must be a https://t.me/\u2026 invite link");
    }
    return v;
  }, "link");
  const inviteOptions = /* @__PURE__ */ __name(() => ({
    ...defined("name", optText("name", 0, 32)),
    ...defined("expireDate", optInt("expireDate")),
    ...defined("memberLimit", checkLimit(optInt("memberLimit"))),
    ...defined("joinRequest", optBool("joinRequest"))
  }), "inviteOptions");
  switch (kind) {
    case "topic-create": {
      const iconColor = optInt("iconColor");
      if (iconColor !== void 0 && !TOPIC_COLORS.includes(iconColor)) {
        throw new AdminActionError(`iconColor must be one of ${TOPIC_COLORS.join(", ")}`);
      }
      return {
        kind: "topic-create",
        name: text2("name", 1, 128),
        ...defined("iconColor", iconColor),
        ...defined("iconEmoji", emoji())
      };
    }
    case "topic-edit":
      return {
        kind: "topic-edit",
        threadId: int("threadId"),
        ...defined("name", optText("name", 0, 128)),
        ...defined("iconEmoji", emoji())
      };
    case "topic-close":
    case "topic-reopen":
    case "topic-delete":
    case "topic-unpin-all":
      return { kind, threadId: int("threadId") };
    case "general-edit":
      return { kind: "general-edit", name: text2("name", 1, 128) };
    case "general-close":
    case "general-reopen":
    case "general-hide":
    case "general-unhide":
    case "general-unpin-all":
    case "topic-icons":
    case "unpin-all":
    case "invite-export":
    case "delete-photo":
    case "admins":
    case "member-count":
    case "watch-members":
    case "unwatch-members":
      return { kind };
    case "bot-topic-settings": {
      const settings = {
        ...defined("hasTopics", optBool("hasTopics")),
        ...defined("usersCreateTopics", optBool("usersCreateTopics")),
        ...defined("sidebar", optBool("sidebar"))
      };
      if (Object.keys(settings).length === 0) {
        throw new AdminActionError(
          "bot-topic-settings needs hasTopics, usersCreateTopics or sidebar"
        );
      }
      return { kind: "bot-topic-settings", ...settings };
    }
    case "pin":
      return {
        kind: "pin",
        messageId: int("messageId"),
        ...defined("silent", optBool("silent"))
      };
    case "unpin":
      return { kind: "unpin", ...defined("messageId", optInt("messageId")) };
    case "delete-messages": {
      const ids = r.messageIds;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 || !ids.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)) {
        throw new AdminActionError("messageIds must be 1-100 message ids");
      }
      return { kind: "delete-messages", messageIds: [...new Set(ids)] };
    }
    case "invite-create":
      return { kind: "invite-create", ...inviteOptions() };
    case "invite-edit":
      return { kind: "invite-edit", link: link(), ...inviteOptions() };
    case "invite-revoke":
      return { kind: "invite-revoke", link: link() };
    case "join-approve":
    case "join-decline":
    case "unban":
    case "member":
      return { kind, userId: userId() };
    case "set-title":
      return { kind: "set-title", title: text2("title", 1, 128) };
    case "set-description":
      return { kind: "set-description", description: text2("description", 0, 255) };
    case "set-photo": {
      const path10 = text2("path", 1, 4096);
      if (!path10.startsWith("/")) {
        throw new AdminActionError("path must be an absolute path");
      }
      return { kind: "set-photo", path: path10 };
    }
    case "set-permissions":
      return { kind: "set-permissions", permissions: rights("permissions", MEMBER_PERMISSIONS) };
    case "ban":
      return {
        kind: "ban",
        userId: userId(),
        ...defined("untilDate", optInt("untilDate")),
        ...defined("revokeMessages", optBool("revokeMessages"))
      };
    case "restrict":
      return {
        kind: "restrict",
        userId: userId(),
        permissions: rights("permissions", MEMBER_PERMISSIONS),
        ...defined("untilDate", optInt("untilDate"))
      };
    case "promote": {
      const title = optText("customTitle", 0, 16);
      if (title !== void 0 && new RegExp("\\p{Extended_Pictographic}", "u").test(title)) {
        throw new AdminActionError("customTitle may not contain emoji");
      }
      return {
        kind: "promote",
        userId: userId(),
        rights: rights("rights", ADMIN_RIGHTS),
        ...defined("customTitle", title)
      };
    }
    case "member-events":
      return { kind: "member-events", ...defined("limit", checkMax(optInt("limit"), 200)) };
    case "grant-access":
      throw new AdminActionError("grant access with the access request, not an admin action");
    case "managed-token":
    case "managed-access":
      throw new AdminActionError("manage bots with the bots request, not an admin action");
  }
}
__name(parseAdminAction, "parseAdminAction");
function checkLimit(value) {
  if (value !== void 0 && value > 99999) {
    throw new AdminActionError("memberLimit must be 1-99999");
  }
  return value;
}
__name(checkLimit, "checkLimit");
function checkMax(value, max) {
  if (value !== void 0 && value > max) {
    throw new AdminActionError(`limit must be at most ${max}`);
  }
  return value;
}
__name(checkMax, "checkMax");
function defined(key, value) {
  return value === void 0 ? {} : { [key]: value };
}
__name(defined, "defined");

// src/shared/buttons.ts
var BUTTON_WHO = ["owner", "access"];
function parseButtonWho(value, what = "who") {
  if (typeof value !== "string" || !BUTTON_WHO.includes(value)) {
    throw new Error(`${what} must be ${BUTTON_WHO.join(" or ")}`);
  }
  return value;
}
__name(parseButtonWho, "parseButtonWho");
var BUTTON_LIMITS = {
  /** Buttons in one row. */
  perRow: 8,
  /** Buttons under one message. */
  total: 100,
  text: 64,
  label: 256,
  /** Telegram's limit for answerCallbackQuery text. */
  toast: 200,
  /** A private reply to a press: one message. */
  reply: 4096,
  url: 2048,
  /** Telegram's limit for copy_text. */
  copy: 256
};
function parseButtons(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("buttons must be a list of rows, each a list of buttons");
  }
  let total = 0;
  const rows = value.map((row, r) => {
    if (!Array.isArray(row) || row.length === 0) {
      throw new Error(`buttons row ${r + 1} must be a non-empty list of buttons`);
    }
    if (row.length > BUTTON_LIMITS.perRow) {
      throw new Error(`buttons row ${r + 1} has more than ${BUTTON_LIMITS.perRow} buttons`);
    }
    total += row.length;
    return row.map((button, b) => parseButton(button, `button ${b + 1} of row ${r + 1}`));
  });
  if (total > BUTTON_LIMITS.total) {
    throw new Error(`at most ${BUTTON_LIMITS.total} buttons under one message`);
  }
  return rows;
}
__name(parseButtons, "parseButtons");
function parseButton(value, where) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be an object with a text`);
  }
  const button = value;
  const known = ["text", "label", "toast", "reply", "who", "url", "copy"];
  const unknown = Object.keys(button).filter((key) => !known.includes(key));
  if (unknown.length > 0) {
    throw new Error(`${where}: unknown field(s) ${unknown.join(", ")}`);
  }
  const text2 = textField(button.text, `${where} text`, BUTTON_LIMITS.text);
  const kinds = ["url", "copy"].filter((key) => button[key] !== void 0);
  if (kinds.length > 1) {
    throw new Error(`${where}: a button is a link (url) or a copy button (copy), not both`);
  }
  if (button.url !== void 0) {
    if (callbackOnly(button)) {
      throw new Error(`${where}: label, toast, reply and who are for callback buttons, not links`);
    }
    const url = textField(button.url, `${where} url`, BUTTON_LIMITS.url);
    if (!/^(https:\/\/|tg:\/\/)/i.test(url)) {
      throw new Error(`${where}: url must start with https:// or tg://`);
    }
    return { text: text2, url };
  }
  if (button.copy !== void 0) {
    if (callbackOnly(button)) {
      throw new Error(
        `${where}: label, toast, reply and who are for callback buttons, not copy buttons`
      );
    }
    return { text: text2, copy: textField(button.copy, `${where} copy`, BUTTON_LIMITS.copy) };
  }
  const label = button.label === void 0 ? void 0 : textField(button.label, `${where} label`, BUTTON_LIMITS.label);
  const toast = button.toast === void 0 ? void 0 : textField(button.toast, `${where} toast`, BUTTON_LIMITS.toast);
  const reply = button.reply === void 0 ? void 0 : textField(button.reply, `${where} reply`, BUTTON_LIMITS.reply);
  const who = button.who === void 0 ? void 0 : parseButtonWho(button.who, `${where} who`);
  return {
    text: text2,
    ...label !== void 0 && { label },
    ...toast !== void 0 && { toast },
    ...reply !== void 0 && { reply },
    ...who !== void 0 && { who }
  };
}
__name(parseButton, "parseButton");
function callbackOnly(button) {
  return ["label", "toast", "reply", "who"].some((key) => button[key] !== void 0);
}
__name(callbackOnly, "callbackOnly");
function textField(value, what, max) {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    throw new Error(`${what} must be a non-empty text of up to ${max} characters`);
  }
  return value;
}
__name(textField, "textField");

// src/shared/chat-actions.ts
var CHAT_ACTIONS = [
  "typing",
  "upload_photo",
  "record_video",
  "upload_video",
  "record_voice",
  "upload_voice",
  "upload_document",
  "choose_sticker",
  "find_location",
  "record_video_note",
  "upload_video_note"
];
function isChatAction(value) {
  return typeof value === "string" && CHAT_ACTIONS.includes(value);
}
__name(isChatAction, "isChatAction");
var CHAT_ACTION_DEFAULT_MS = 60 * 1e3;
var CHAT_ACTION_MAX_MS = 5 * 60 * 1e3;

// src/shared/client.ts
import { connect } from "node:net";

// src/shared/ndjson.ts
var DEFAULT_MAX_LINE_LENGTH = 1024 * 1024;
var NdjsonError = class extends Error {
  static {
    __name(this, "NdjsonError");
  }
  name = "NdjsonError";
};
function encode(message) {
  return `${JSON.stringify(message)}
`;
}
__name(encode, "encode");
var NdjsonDecoder = class {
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
    const values2 = [];
    let newline = this.#buffer.indexOf("\n");
    while (newline !== -1) {
      const line = this.#buffer.slice(0, newline).trim();
      this.#buffer = this.#buffer.slice(newline + 1);
      if (line.length > this.#maxLineLength) {
        throw new NdjsonError(`line exceeds ${this.#maxLineLength} characters`);
      }
      if (line !== "") {
        values2.push(parseLine(line));
      }
      newline = this.#buffer.indexOf("\n");
    }
    if (this.#buffer.length > this.#maxLineLength) {
      throw new NdjsonError(`line exceeds ${this.#maxLineLength} characters`);
    }
    return values2;
  }
  /** True when a partial line is buffered (the stream ended mid-message). */
  get hasPartialLine() {
    return this.#buffer.trim() !== "";
  }
};
function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch (error) {
    throw new NdjsonError(`malformed JSON line: ${error.message}`);
  }
}
__name(parseLine, "parseLine");

// src/shared/config.ts
var import_yaml = __toESM(require_dist(), 1);
import { readFileSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { inspect } from "node:util";

// src/shared/boosts.ts
var BOOST_THANKS_ROUTES = ["deterministic"];
var BOOST_PLACEHOLDERS = ["name", "first_name", "username", "group", "count"];

// src/shared/guard.ts
var GUARD_DECISIONS = ["approve", "decline", "queue"];
var GUARD_ROUTES = ["deterministic", "triage"];
var GUARD_SOURCE_KEYS = ["owner-invited", "link", "direct"];
var DEFAULT_GUARD_MAX_PER_MINUTE = 20;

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
var CUSTOM_EMOJI_ID = /^\d{1,32}$/;

// src/shared/routes.ts
var ROUTES = ["agent", "delegate", "triage", "deterministic"];
var HELPER_ROUTES = ["delegate", "triage"];
var ROUTE_SPEC_KEYS = [
  "route",
  "delegate",
  "triage",
  "instructions",
  "instructions-file",
  "model"
];
var RouteError = class extends Error {
  static {
    __name(this, "RouteError");
  }
  name = "RouteError";
};
function parseRouteSpec(map, where, options2) {
  const route = map.route ?? options2.default;
  if (typeof route !== "string" || !ROUTES.includes(route)) {
    throw new RouteError(`${where}.route must be one of ${options2.allowed.join(", ")}`);
  }
  if (!options2.allowed.includes(route)) {
    const reason = options2.refused?.[route];
    throw new RouteError(
      `${where}.route: ${route} is not allowed here${reason ? ` (${reason})` : ""}; use ${options2.allowed.join(", ")}`
    );
  }
  const spec = { route };
  for (const helper of HELPER_ROUTES) {
    if (map[helper] === void 0) {
      continue;
    }
    if (!options2.allowed.includes(helper)) {
      throw new RouteError(`${where}.${helper}: route ${helper} is not allowed here`);
    }
    spec[helper] = parseDefinition(map[helper], `${where}.${helper}`, options2);
  }
  const flat = parseFlatDefinition(map, where, options2);
  if (flat !== void 0) {
    if (!isHelperRoute(spec.route)) {
      throw new RouteError(
        `${where}: instructions and model apply only to route ${HELPER_ROUTES.filter((r) => options2.allowed.includes(r)).join(" or ")}`
      );
    }
    if (spec[spec.route] !== void 0) {
      throw new RouteError(
        `${where}: route ${spec.route} is defined under ${spec.route}:, so leave out the flat instructions and model`
      );
    }
    spec[spec.route] = flat;
  }
  if (isHelperRoute(spec.route) && spec[spec.route] === void 0 && !options2.definitionOptional) {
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
function parseDefinition(value, where, options2) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new RouteError(
      `${where} must be a map with instructions or instructions-file, and model`
    );
  }
  const map = value;
  const unknown = Object.keys(map).filter(
    (key) => !["instructions", "instructions-file", "model"].includes(key)
  );
  if (unknown.length > 0) {
    throw new RouteError(
      `${where}: unknown key ${unknown[0]}; known: instructions, instructions-file, model`
    );
  }
  const definition = parseFlatDefinition(map, where, options2);
  if (definition === void 0) {
    throw new RouteError(`${where} needs instructions or instructions-file`);
  }
  return definition;
}
__name(parseDefinition, "parseDefinition");
function parseFlatDefinition(map, where, options2) {
  if (map["instructions-file"] !== void 0 && map.instructions !== void 0) {
    throw new RouteError(`${where}: set instructions or instructions-file, not both`);
  }
  let instructions;
  if (map["instructions-file"] !== void 0) {
    const text2 = options2.readInstructions(map["instructions-file"], `${where}.instructions-file`);
    if (text2.trim() === "") {
      throw new RouteError(`${where}.instructions-file is empty`);
    }
    instructions = text2.trim();
  } else if (map.instructions !== void 0) {
    if (typeof map.instructions !== "string" || map.instructions.trim() === "") {
      throw new RouteError(`${where}.instructions must be a non-empty text`);
    }
    instructions = map.instructions.trim();
  }
  let model;
  if (map.model !== void 0) {
    if (typeof map.model !== "string" || map.model.trim() === "") {
      throw new RouteError(`${where}.model must be a model name`);
    }
    model = map.model.trim();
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
function parseLooseRouteSpec(map, where, options2) {
  const loose = { ...options2, definitionOptional: true };
  const modelOnly = map.model !== void 0 && map.instructions === void 0 && map["instructions-file"] === void 0;
  if (!modelOnly) {
    return parseRouteSpec(map, where, loose);
  }
  if (typeof map.model !== "string" || map.model.trim() === "") {
    throw new RouteError(`${where}.model must be a model name`);
  }
  const { model, ...rest } = map;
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

// src/shared/tags.ts
var TAG_ROUTES = ["agent", "delegate", "triage"];
var TAG_FROM = ["allowed", "all"];
var MOVED_NOTES = ["ephemeral", "public", "none"];
var TAG = /^[\p{L}\p{N}_]{1,64}$/u;
function normalizeTag(value) {
  const tag = (value.startsWith("#") ? value.slice(1) : value).toLowerCase();
  return TAG.test(tag) ? tag : void 0;
}
__name(normalizeTag, "normalizeTag");

// src/shared/watch.ts
var GITHUB_EVENTS = [
  "issue-opened",
  "issue-closed",
  "issue-reopened",
  "pr-opened",
  "pr-closed",
  "pr-merged",
  "pr-reopened"
];
var DEFAULT_WATCH_INTERVAL_MS = 5 * 60 * 1e3;
var MIN_WATCH_INTERVAL_MS = 60 * 1e3;
var GITHUB_ANONYMOUS_LIMIT_PER_HOUR = 60;
var DEFAULT_GITHUB_BUDGET_PER_HOUR = 50;
function githubRequestsPerHour(config) {
  return config.repos.length * (36e5 / config.intervalMs);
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
  "url"
];
var DEFAULT_WATCH_TEXT = "{icon} {repo}#{number} {kind} {action}: {title} ({author})\n{url}";

// src/shared/format.ts
var TEXT_FORMATS = ["plain", "markdown", "html"];
var SAFE_URL = /^(https?:\/\/|tg:\/\/|mailto:)[^\s]+$/i;
function parseLinkPreview(value) {
  if (value === void 0 || typeof value === "boolean") {
    return value;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("linkPreview must be true, false or {url?, above?, large?}");
  }
  const record = value;
  const unknown = Object.keys(record).filter((key) => !["url", "above", "large"].includes(key));
  if (unknown.length > 0) {
    throw new Error(`linkPreview: unknown field(s) ${unknown.join(", ")}`);
  }
  if (record.url !== void 0 && (typeof record.url !== "string" || record.url.length > 2048 || !SAFE_URL.test(record.url))) {
    throw new Error("linkPreview.url must be an https:// or http:// address");
  }
  for (const key of ["above", "large"]) {
    if (record[key] !== void 0 && typeof record[key] !== "boolean") {
      throw new Error(`linkPreview.${key} must be true or false`);
    }
  }
  return {
    ...typeof record.url === "string" && { url: record.url },
    ...record.above === true && { above: true },
    ...record.large === true && { large: true }
  };
}
__name(parseLinkPreview, "parseLinkPreview");

// src/shared/welcome.ts
var WELCOME_LEVELS = ["owner", "allowed", "stranger"];
var WELCOME_ROUTES = ["deterministic", "triage", "delegate"];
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
function unknownPlaceholders(template, known = WELCOME_PLACEHOLDERS) {
  const unknown = /* @__PURE__ */ new Set();
  for (const match of template.matchAll(PLACEHOLDER)) {
    const name = match[1];
    if (!known.includes(name)) {
      unknown.add(name);
    }
  }
  return [...unknown];
}
__name(unknownPlaceholders, "unknownPlaceholders");

// src/shared/widgets.ts
var WIDGET_LIMITS = {
  /** HTML of the widget, in bytes of UTF-8. */
  html: 32768,
  /** The HTML compressed by zlib at the maximum level. */
  compressed: 4096,
  /** public_data and chat_data, each, in bytes of UTF-8. */
  data: 1024,
  /** An answer to a widget's request. */
  answer: 1024,
  /** Telegram clamps the width to 200 and up, the height to 50-600. */
  minWidth: 200,
  maxWidth: 2e3,
  minHeight: 50,
  maxHeight: 600,
  /** A caption, in characters. */
  caption: 1024
};
var WIDGET_ROUTES = ["agent", "triage", "delegate"];
var DEFAULT_WIDGETS_CONFIG = {
  default: { route: "agent" },
  types: {}
};
var WIDGET_TYPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
function isWidgetRoute(value) {
  return typeof value === "string" && WIDGET_ROUTES.includes(value);
}
__name(isWidgetRoute, "isWidgetRoute");
function isWidgetType(value) {
  return typeof value === "string" && WIDGET_TYPE.test(value);
}
__name(isWidgetType, "isWidgetType");
var WidgetError = class extends Error {
  static {
    __name(this, "WidgetError");
  }
  name = "WidgetError";
};
var bytes = /* @__PURE__ */ __name((text2) => Buffer.byteLength(text2, "utf8"), "bytes");
function checkData(name, value, limit = WIDGET_LIMITS.data) {
  if (typeof value !== "string") {
    throw new WidgetError(`${name} must be a string (often JSON)`);
  }
  const size = bytes(value);
  if (size > limit) {
    throw new WidgetError(`${name} is ${size} bytes; at most ${limit} bytes of UTF-8`);
  }
  return value;
}
__name(checkData, "checkData");
function positiveInt(record, name) {
  const value = record[name];
  if (value === void 0) {
    return void 0;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new WidgetError(`${name} must be a positive integer`);
  }
  return value;
}
__name(positiveInt, "positiveInt");
function widgetId(record) {
  const id = positiveInt(record, "widgetId");
  if (id === void 0) {
    throw new WidgetError("widgetId is required: the id create or list gave");
  }
  return id;
}
__name(widgetId, "widgetId");
function parseWidgetAction(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new WidgetError("the widget action must be an object with a kind");
  }
  const record = value;
  switch (record.kind) {
    case "create": {
      const path10 = record.layoutPath;
      if (typeof path10 !== "string" || !path10.startsWith("/") || path10.length > 4096) {
        throw new WidgetError("layoutPath must be the absolute path of the HTML layout file");
      }
      const width = positiveInt(record, "width");
      const height = positiveInt(record, "height");
      if (width !== void 0 && (width < WIDGET_LIMITS.minWidth || width > WIDGET_LIMITS.maxWidth)) {
        throw new WidgetError(`width must be ${WIDGET_LIMITS.minWidth}-${WIDGET_LIMITS.maxWidth}`);
      }
      if (height !== void 0 && (height < WIDGET_LIMITS.minHeight || height > WIDGET_LIMITS.maxHeight)) {
        throw new WidgetError(
          `height must be ${WIDGET_LIMITS.minHeight}-${WIDGET_LIMITS.maxHeight}`
        );
      }
      const caption = record.caption;
      if (caption !== void 0 && (typeof caption !== "string" || caption.length > WIDGET_LIMITS.caption)) {
        throw new WidgetError(`caption must be text of up to ${WIDGET_LIMITS.caption} characters`);
      }
      if (record.interactive !== void 0 && typeof record.interactive !== "boolean") {
        throw new WidgetError("interactive must be true or false");
      }
      if (record.silent !== void 0 && typeof record.silent !== "boolean") {
        throw new WidgetError("silent must be true or false");
      }
      if (record.type !== void 0 && !isWidgetType(record.type)) {
        throw new WidgetError(
          "type must be 1-64 letters, digits, '-', '_' or '.', starting with a letter or digit"
        );
      }
      const threadId = positiveInt(record, "threadId");
      return {
        kind: "create",
        layoutPath: path10,
        ...threadId !== void 0 && { threadId },
        ...width !== void 0 && { width },
        ...height !== void 0 && { height },
        ...record.publicData !== void 0 && {
          publicData: checkData("publicData", record.publicData)
        },
        ...record.chatData !== void 0 && { chatData: checkData("chatData", record.chatData) },
        ...typeof caption === "string" && caption !== "" && { caption },
        ...typeof record.type === "string" && { type: record.type },
        ...typeof record.interactive === "boolean" && { interactive: record.interactive },
        ...record.inertData !== void 0 && {
          inertData: checkData("inertData", record.inertData)
        },
        ...record.silent === true && { silent: true }
      };
    }
    case "update": {
      const id = widgetId(record);
      if (record.publicData === void 0 && record.chatData === void 0) {
        throw new WidgetError("an update needs publicData, chatData or both");
      }
      return {
        kind: "update",
        widgetId: id,
        ...record.publicData !== void 0 && {
          publicData: checkData("publicData", record.publicData)
        },
        ...record.chatData !== void 0 && { chatData: checkData("chatData", record.chatData) }
      };
    }
    case "stop":
    case "resume":
    case "remove":
    case "resend":
      return { kind: record.kind, widgetId: widgetId(record) };
    case "answer": {
      const queryId = record.queryId;
      if (typeof queryId !== "string" || queryId === "" || queryId.length > 256) {
        throw new WidgetError("queryId is required: the id of the widget's request");
      }
      if (record.by !== void 0 && !isWidgetRoute(record.by)) {
        throw new WidgetError(`by must be one of ${WIDGET_ROUTES.join(", ")}`);
      }
      return {
        kind: "answer",
        queryId,
        ...record.data !== void 0 && {
          data: checkData("data", record.data, WIDGET_LIMITS.answer)
        },
        ...isWidgetRoute(record.by) && { by: record.by }
      };
    }
    case "handler": {
      const type = record.type;
      if (type !== "*" && !isWidgetType(type)) {
        throw new WidgetError("type must be a widget type, or * for types without their own");
      }
      const route = record.route;
      if (route !== "config" && !isWidgetRoute(route)) {
        throw new WidgetError(`route must be one of ${WIDGET_ROUTES.join(", ")} or config`);
      }
      const model = record.model;
      if (model !== void 0 && (typeof model !== "string" || model === "" || model.length > 128)) {
        throw new WidgetError("model must be a model name");
      }
      return {
        kind: "handler",
        type,
        route,
        ...typeof model === "string" && { model }
      };
    }
    case "list":
      return { kind: "list" };
    default:
      throw new WidgetError(
        "kind must be create, update, answer, handler, list, remove, resend, stop or resume"
      );
  }
}
__name(parseWidgetAction, "parseWidgetAction");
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
  const extra = Object.keys(record).filter((key) => !HANDLER_KEYS.includes(key));
  if (extra.length > 0) {
    throw new WidgetError(`${where}: unknown key(s): ${extra.join(", ")}`);
  }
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
    ...spec.delegate !== void 0 && { delegate: spec.delegate }
  };
}
__name(parseHandlerConfig, "parseHandlerConfig");
function isMap(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
__name(isMap, "isMap");
var noInstructionFiles = /* @__PURE__ */ __name((_value, where) => {
  throw new WidgetError(`${where}: instruction files need a config file to resolve them against`);
}, "noInstructionFiles");
function parseWidgetsConfig(value, where, readInstructions = noInstructionFiles) {
  if (!isMap(value)) {
    throw new WidgetError(`${where} must be a map (default, types)`);
  }
  const unknown = Object.keys(value).filter((key) => !["default", "types"].includes(key));
  if (unknown.length > 0) {
    const old = unknown.find((key) => ["handler", "model", "instructions"].includes(key));
    throw new WidgetError(
      old !== void 0 ? `${where}.${old}: the default handler's settings go under default: (with route: instead of handler:)` : `${where}: unknown key(s): ${unknown.join(", ")}`
    );
  }
  let base = DEFAULT_WIDGETS_CONFIG.default;
  if (value.default !== void 0) {
    if (!isMap(value.default)) {
      throw new WidgetError(`${where}.default must be a map (route, triage, delegate, ...)`);
    }
    base = parseHandlerConfig(value.default, `${where}.default`, "agent", readInstructions);
  }
  const types = {};
  if (value.types !== void 0) {
    if (!isMap(value.types)) {
      throw new WidgetError(`${where}.types must be a map of widget types`);
    }
    for (const [type, entry] of Object.entries(value.types)) {
      const at = `${where}.types.${type}`;
      if (!isWidgetType(type)) {
        throw new WidgetError(
          `${at}: a widget type is 1-64 letters, digits, '-', '_' or '.', starting with a letter or digit`
        );
      }
      if (!isMap(entry)) {
        throw new WidgetError(`${at} must be a map (route, triage, delegate, ...)`);
      }
      if (entry.route === void 0 && entry.handler === void 0) {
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
var DAY_MS = 24 * 60 * 60 * 1e3;
var DEFAULT_STALE_AFTER_MS = 10 * 60 * 1e3;
var DEFAULT_RETENTION_MS = 7 * DAY_MS;
var DURATION_UNITS = {
  h: 60 * 60 * 1e3,
  d: DAY_MS,
  w: 7 * DAY_MS,
  m: 30 * DAY_MS,
  // months, approximated as 30 days
  y: 365 * DAY_MS
};
function parseDuration(value, where = "duration") {
  const match = typeof value === "string" ? /^\s*(\d+)\s*([hdwmy])\s*$/i.exec(value) : null;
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
var DEFAULT_USAGE_RETENTION_MS = 365 * DAY_MS;
function parsePinnedRetention(value, where) {
  if (value === void 0 || value === "forever") {
    return void 0;
  }
  return parseDuration(value, where);
}
__name(parsePinnedRetention, "parsePinnedRetention");
function parsePinsFrom(value, where) {
  if (value === void 0) {
    return "allowed";
  }
  if (typeof value !== "string" || !PINS_FROM.includes(value)) {
    throw new ConfigError(`${where} must be one of ${PINS_FROM.join(", ")}`);
  }
  return value;
}
__name(parsePinsFrom, "parsePinsFrom");
var DEFAULT_KEEP_REACTION = "\u270D";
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
__name(parseKeepReaction, "parseKeepReaction");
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
__name(parseWidgets, "parseWidgets");
var CONFIRM_POLICIES = ["destructive", "always", "never"];
var DEFAULT_TELEMETRY = {
  logLevel: "info",
  includeNames: false,
  logMaxBytes: 5 * 1024 * 1024,
  logFiles: 3,
  metrics: true,
  metricsIntervalMs: 3e4,
  traces: false
};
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
__name(parseInterval, "parseInterval");
var LOG_LEVELS = ["debug", "info", "warn", "error"];
function parseSize(value, where) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 64 * 1024) {
    return value;
  }
  const match = typeof value === "string" ? /^\s*(\d+)\s*(KiB|MiB|GiB|K|M|G)?\s*$/i.exec(value) : null;
  if (match !== null) {
    const unit = (match[2] ?? "").toLowerCase().charAt(0);
    const factor = unit === "k" ? 1024 : unit === "m" ? 1024 ** 2 : unit === "g" ? 1024 ** 3 : 1;
    const bytes2 = Number(match[1]) * factor;
    if (bytes2 >= 64 * 1024) {
      return bytes2;
    }
  }
  throw new ConfigError(`${where} must be a size of at least 64KiB, such as 5MiB`);
}
__name(parseSize, "parseSize");
function parseTelemetry(value, base, where) {
  const map = expectMap(value, where);
  rejectUnknownKeys(
    map,
    [
      "dir",
      "log-level",
      "include-names",
      "log-max-size",
      "log-files",
      "metrics",
      "metrics-interval",
      "traces"
    ],
    where
  );
  const out = { ...base };
  if (map.dir !== void 0) {
    if (typeof map.dir !== "string" || map.dir.trim() === "") {
      throw new ConfigError(`${where}.dir must be a folder path`);
    }
    const dir = expandHome(map.dir.trim());
    if (!path.isAbsolute(dir)) {
      throw new ConfigError(`${where}.dir must be absolute (or start with ~/)`);
    }
    out.dir = dir;
  }
  if (map["log-level"] !== void 0) {
    if (typeof map["log-level"] !== "string" || !LOG_LEVELS.includes(map["log-level"])) {
      throw new ConfigError(`${where}.log-level must be one of ${LOG_LEVELS.join(", ")}`);
    }
    out.logLevel = map["log-level"];
  }
  if (map["include-names"] !== void 0) {
    if (typeof map["include-names"] !== "boolean") {
      throw new ConfigError(`${where}.include-names must be true or false`);
    }
    out.includeNames = map["include-names"];
  }
  if (map["log-max-size"] !== void 0) {
    out.logMaxBytes = parseSize(map["log-max-size"], `${where}.log-max-size`);
  }
  if (map["log-files"] !== void 0) {
    const files = map["log-files"];
    if (typeof files !== "number" || !Number.isSafeInteger(files) || files < 0 || files > 20) {
      throw new ConfigError(`${where}.log-files must be a whole number from 0 to 20`);
    }
    out.logFiles = files;
  }
  for (const key of ["metrics", "traces"]) {
    if (map[key] !== void 0) {
      if (typeof map[key] !== "boolean") {
        throw new ConfigError(`${where}.${key} must be true or false`);
      }
      out[key] = map[key];
    }
  }
  if (map["metrics-interval"] !== void 0) {
    out.metricsIntervalMs = parseInterval(map["metrics-interval"], `${where}.metrics-interval`);
  }
  return out;
}
__name(parseTelemetry, "parseTelemetry");
function parseConfirm(value, where) {
  if (typeof value !== "string" || !CONFIRM_POLICIES.includes(value)) {
    throw new ConfigError(`${where} must be one of ${CONFIRM_POLICIES.join(", ")}`);
  }
  return value;
}
__name(parseConfirm, "parseConfirm");
var DEFAULT_TRANSCRIBE_VENV = "~/.local/share/teleclaude/whisper";
var DEFAULT_TRANSCRIBE_MODEL = "large-v3-turbo";
var DEFAULT_TRANSCRIBE_MAX_DURATION_MS = 10 * 60 * 1e3;
var DEFAULT_TRANSCRIBE_TIMEOUT_MS = 5 * 60 * 1e3;
var COMMAND_NAME = /^[a-z0-9_]{1,32}$/;
var RESERVED_COMMANDS = [
  "help",
  "status",
  "allow",
  "revoke",
  "users",
  "info"
];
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
var DEFAULT_DELEGATE_MODEL = "haiku";
function defaultConfigPath(env = process.env) {
  if (env.TELECLAUDE_CONFIG) {
    return env.TELECLAUDE_CONFIG;
  }
  const base = env.XDG_CONFIG_HOME || path.join(homedir(), ".config");
  return path.join(base, "teleclaude", "config.yaml");
}
__name(defaultConfigPath, "defaultConfigPath");
function managedBotsPath(configFile = defaultConfigPath()) {
  return path.join(path.dirname(configFile), "managed-bots.yaml");
}
__name(managedBotsPath, "managedBotsPath");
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
__name(readPrivate, "readPrivate");
async function loadConfig(file = defaultConfigPath()) {
  const text2 = await readPrivate(file, false);
  const managedFile = managedBotsPath(file);
  const managed = await readPrivate(managedFile, true);
  return parseConfig(
    text2,
    file,
    managed === void 0 ? void 0 : { text: managed, source: managedFile }
  );
}
__name(loadConfig, "loadConfig");
function mergeManaged(root, managed, managedBy) {
  let raw;
  try {
    raw = (0, import_yaml.parse)(managed.text);
  } catch (error) {
    const line = error.linePos?.[0]?.line;
    throw new ConfigError(
      `${managed.source}: invalid YAML${line === void 0 ? "" : ` at line ${line}`}`
    );
  }
  if (raw === null || raw === void 0) {
    return;
  }
  const file = expectMap(raw, managed.source);
  rejectUnknownKeys(
    file,
    ENVIRONMENT_SECTIONS.map(([section]) => section),
    managed.source
  );
  for (const [section, environment] of ENVIRONMENT_SECTIONS) {
    if (file[section] === void 0 || file[section] === null) {
      continue;
    }
    const entries = expectMap(file[section], `${managed.source}: ${section}`);
    const own = root[section] === void 0 || root[section] === null ? {} : expectMap(root[section], `${section}`);
    for (const [name, value] of Object.entries(entries)) {
      const where = `${managed.source}: ${section}.${name}`;
      const entry = expectMap(value, where);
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
function parseConfig(text2, source = "config", managed, options2 = {}) {
  const readSettings = options2.readFile ?? readSettingsFile;
  let raw;
  try {
    raw = (0, import_yaml.parse)(text2);
  } catch (error) {
    throw new ConfigError(`${source}: invalid YAML: ${error.message}`);
  }
  const root = expectMap(raw, source);
  const managedBy = /* @__PURE__ */ new Map();
  if (managed !== void 0) {
    mergeManaged(root, managed, managedBy);
  }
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
      "sidecar"
    ],
    source
  );
  const defaultSidecarScope = root.sidecar === void 0 ? true : parseSidecar(root.sidecar, true, `${source}: sidecar`);
  const defaultTelemetry = root.telemetry === void 0 ? DEFAULT_TELEMETRY : parseTelemetry(root.telemetry, DEFAULT_TELEMETRY, `${source}: telemetry`);
  const defaultConfirm = root.confirm === void 0 ? "destructive" : parseConfirm(root.confirm, `${source}: confirm`);
  const defaultStaleAfterMs = root["stale-after"] === void 0 ? DEFAULT_STALE_AFTER_MS : parseStaleAfter(root["stale-after"], `${source}: stale-after`);
  const defaultTranscribe = root.transcribe === void 0 ? void 0 : parseTranscribe(root.transcribe, `${source}: transcribe`);
  const defaultRetentionMs = root.retention === void 0 ? DEFAULT_RETENTION_MS : parseDuration(root.retention, `${source}: retention`);
  if (root.telegram === void 0 && root["telegram-test"] === void 0) {
    throw new ConfigError(`${source}: telegram must configure at least one bot`);
  }
  const bots = /* @__PURE__ */ new Map();
  for (const [section, environment] of ENVIRONMENT_SECTIONS) {
    if (root[section] === void 0) {
      continue;
    }
    const telegram = expectMap(root[section], `${source}: ${section}`);
    for (const [name, value] of Object.entries(telegram)) {
      const where = `${source}: ${section}.${name}`;
      if (!BOT_NAME.test(name)) {
        throw new ConfigError(`${where}: bot names may contain only letters, digits, _ and -`);
      }
      const settings = withSettings(expectMap(value, where), where, source, readSettings);
      const bot = settings.bot;
      const baseOf = /* @__PURE__ */ __name((key) => settings.keys.has(key) ? settings.dir : void 0, "baseOf");
      if (bot.delegate !== void 0) {
        throw new ConfigError(
          `${where}: delegate: is now delegation: (mode, and a delegate: and triage: definition each)`
        );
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
          "stream-drafts",
          "permission-relay",
          "permission-relay-timeout",
          "sidecar",
          "alerts",
          "tags",
          "peers",
          "status-message",
          "strangers",
          "welcome",
          "boosts",
          "guard",
          "watch"
        ],
        where
      );
      const strangers = parseStrangers(bot.strangers, `${where}.strangers`);
      const welcome = bot.welcome === void 0 || bot.welcome === null ? void 0 : parseWelcome(bot.welcome, `${where}.welcome`, baseOf("welcome"));
      const guard = bot.guard === void 0 || bot.guard === null ? void 0 : parseGuard(bot.guard, `${where}.guard`, baseOf("guard"));
      const watch = bot.watch === void 0 || bot.watch === null ? void 0 : parseWatch(bot.watch, `${where}.watch`, baseOf("watch"));
      const boosts = bot.boosts === void 0 || bot.boosts === null ? void 0 : parseBoosts(bot.boosts, `${where}.boosts`);
      const peers = parsePeerLimits(bot.peers, `${where}.peers`);
      const statusMessage = parseStatusMessage(bot["status-message"], `${where}.status-message`);
      const alerts = parseAlerts(bot.alerts, `${where}.alerts`);
      const tags = parseTags(bot.tags, `${where}.tags`, {
        baseDir: baseOf("tags"),
        files: true
      });
      const quietNotices = bot["quiet-notices"] ?? true;
      if (typeof quietNotices !== "boolean") {
        throw new ConfigError(`${where}: quiet-notices must be true or false`);
      }
      const streamDrafts = bot["stream-drafts"] ?? false;
      if (typeof streamDrafts !== "boolean") {
        throw new ConfigError(`${where}: stream-drafts must be true or false`);
      }
      const permissionRelay = bot["permission-relay"] ?? false;
      if (typeof permissionRelay !== "boolean") {
        throw new ConfigError(`${where}: permission-relay must be true or false`);
      }
      const permissionRelayTimeoutMs = bot["permission-relay-timeout"] === void 0 ? DEFAULT_PERMISSION_RELAY_TIMEOUT_MS : parseShortDuration(
        bot["permission-relay-timeout"],
        `${where}: permission-relay-timeout`
      );
      const token = bot["api-key"];
      if (typeof token !== "string" || !TOKEN.test(token.trim())) {
        throw new ConfigError(`${where}: api-key must be a bot token as issued by BotFather`);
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
      const transcribe = bot.transcribe === false ? void 0 : bot.transcribe === void 0 ? defaultTranscribe : parseTranscribe(bot.transcribe, `${where}.transcribe`, baseOf("transcribe"));
      const canonical = canonicalBotName(environment, name);
      bots.set(canonical, {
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
        ...streamDrafts && { streamDrafts: true },
        permissionRelay,
        permissionRelayTimeoutMs,
        // A bot's own sidecar section overrides the top-level one.
        sidecarScope: bot.sidecar === void 0 ? defaultSidecarScope : parseSidecar(bot.sidecar, defaultSidecarScope, `${where}.sidecar`),
        alerts,
        tags,
        peers,
        statusMessage,
        strangers,
        ...welcome !== void 0 && { welcome },
        ...boosts !== void 0 && { boosts },
        ...guard !== void 0 && { guard },
        ...watch !== void 0 && { watch },
        ...managedBy.has(canonical) && { managedBy: managedBy.get(canonical) }
      });
    }
  }
  if (bots.size === 0) {
    throw new ConfigError(`${source}: telegram must configure at least one bot`);
  }
  checkGithubBudget(bots, source);
  const defaultBot = root["default-bot"];
  if (defaultBot !== void 0) {
    expectBot(defaultBot, bots, `${source}: default-bot`);
  }
  const projects = /* @__PURE__ */ new Map();
  if (root.projects !== void 0) {
    for (const [dir, bot] of Object.entries(expectMap(root.projects, `${source}: projects`))) {
      const where = `${source}: projects.${dir}`;
      expectBot(bot, bots, where);
      projects.set(normaliseDir(dir, where), bot);
    }
  }
  return {
    bots,
    ...typeof defaultBot === "string" && { defaultBot },
    projects
  };
}
__name(parseConfig, "parseConfig");
function resolveBot(config, options2 = {}) {
  const { projectDir, env = process.env } = options2;
  const choose = /* @__PURE__ */ __name((name, why) => {
    const bot = config.bots.get(name);
    if (bot === void 0) {
      throw new ConfigError(`${why} names unknown bot "${name}"; configured: ${botList(config)}`);
    }
    return bot;
  }, "choose");
  if (env.TELECLAUDE_BOT) {
    return choose(env.TELECLAUDE_BOT, "TELECLAUDE_BOT");
  }
  if (projectDir !== void 0) {
    const dir = path.resolve(projectDir);
    let best;
    for (const candidate of config.projects.keys()) {
      const contains = dir === candidate || dir.startsWith(candidate + path.sep);
      if (contains && (best === void 0 || candidate.length > best.length)) {
        best = candidate;
      }
    }
    if (best !== void 0) {
      return choose(config.projects.get(best), `projects.${best}`);
    }
  }
  if (config.defaultBot !== void 0) {
    return choose(config.defaultBot, "default-bot");
  }
  if (config.bots.size === 1) {
    return config.bots.values().next().value;
  }
  throw new ConfigError(
    `several bots are configured (${botList(config)}); set default-bot, map this project under projects, or set TELECLAUDE_BOT`
  );
}
__name(resolveBot, "resolveBot");
function parseCommands(value, where, baseDir) {
  const commands = parseCommandEntries(value, where, { baseDir });
  if (!commands.has("start")) {
    commands.set("start", { description: DEFAULT_START_DESCRIPTION });
  }
  return commands;
}
__name(parseCommands, "parseCommands");
function parseCommandEntries(value, where, options2 = {}) {
  const commands = /* @__PURE__ */ new Map();
  const entries = value === void 0 ? {} : expectMap(value, where);
  for (const [name, spec] of Object.entries(entries)) {
    const at = `${where}.${name}`;
    if (!COMMAND_NAME.test(name)) {
      throw new ConfigError(
        `${at}: command names may contain only lowercase letters, digits and _ (up to 32)`
      );
    }
    if (RESERVED_COMMANDS.includes(name)) {
      throw new ConfigError(`${at}: /${name} is one of teleclaude's own commands`);
    }
    const map = spec === null ? {} : expectMap(spec, at);
    rejectUnknownKeys(map, ["description", "response", "photo", "ephemeral"], at);
    const description = map.description ?? (name === "start" ? DEFAULT_START_DESCRIPTION : void 0);
    if (typeof description !== "string" || description.trim() === "" || description.length > 256) {
      throw new ConfigError(`${at}.description must be a text of up to 256 characters`);
    }
    if (map.response !== void 0 && (typeof map.response !== "string" || map.response.trim() === "")) {
      throw new ConfigError(`${at}.response must be a non-empty text`);
    }
    if (map.ephemeral !== void 0 && typeof map.ephemeral !== "boolean") {
      throw new ConfigError(`${at}.ephemeral must be true or false`);
    }
    const photo = map.photo === void 0 ? void 0 : checkPhoto(map.photo, `${at}.photo`, options2.baseDir);
    commands.set(name, {
      description: description.trim(),
      ...typeof map.response === "string" && { response: map.response },
      ...photo !== void 0 && { photo },
      ...map.ephemeral === true && { ephemeral: true }
    });
  }
  return commands;
}
__name(parseCommandEntries, "parseCommandEntries");
var PHOTO_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
var MAX_PHOTO_BYTES = 10 * 1024 * 1024;
function checkPhoto(value, where, baseDir) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${where} must be the path of an image file`);
  }
  const expanded = expandHome(value.trim());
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
function parseDelegate(value, where, baseDir) {
  const map = expectMap(value, where);
  if (map.model !== void 0) {
    throw new ConfigError(
      `${where}.model is now a model per helper: ${where}.delegate.model and ${where}.triage.model`
    );
  }
  if (map.instructions !== void 0) {
    throw new ConfigError(
      `${where}.instructions is now an instructions-file per helper: ${where}.delegate.instructions-file and ${where}.triage.instructions-file`
    );
  }
  rejectUnknownKeys(map, ["mode", "triage", "delegate"], where);
  const mode = map.mode ?? "delegate";
  if (typeof mode === "string" && OLD_DELEGATE_MODES[mode] !== void 0) {
    throw new ConfigError(`${where}: mode: ${mode} is now mode: ${OLD_DELEGATE_MODES[mode]}`);
  }
  if (typeof mode !== "string" || !DELEGATE_MODES.includes(mode)) {
    throw new ConfigError(`${where}.mode must be one of ${DELEGATE_MODES.join(", ")}`);
  }
  const definitions = {};
  for (const helper of ["triage", "delegate"]) {
    const given = map[helper];
    if (given === void 0 || given === null) {
      continue;
    }
    const at = `${where}.${helper}`;
    const definition = expectMap(given, at);
    rejectUnknownKeys(definition, ["instructions", "instructions-file", "model"], at);
    const spec = looseRouteSpecOf({ ...definition, route: helper }, at, {
      allowed: [helper],
      default: helper,
      readInstructions: /* @__PURE__ */ __name((file, fileAt) => readInstructionsFile(file, fileAt, baseDir), "readInstructions")
    });
    const parsed = spec[helper];
    if (parsed !== void 0) {
      definitions[helper] = parsed;
    }
  }
  return { mode, ...definitions };
}
__name(parseDelegate, "parseDelegate");
function expectMap(value, where) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be a mapping`);
  }
  return value;
}
__name(expectMap, "expectMap");
function parseSidecar(value, base, where) {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["scope"], where);
  if (map.scope === void 0) {
    return base;
  }
  if (typeof map.scope !== "boolean") {
    throw new ConfigError(`${where}: scope must be true or false`);
  }
  return map.scope;
}
__name(parseSidecar, "parseSidecar");
function rejectUnknownKeys(map, known, where) {
  for (const key of Object.keys(map)) {
    if (!known.includes(key)) {
      throw new ConfigError(`${where}: unknown key "${key}" (expected: ${known.join(", ")})`);
    }
  }
}
__name(rejectUnknownKeys, "rejectUnknownKeys");
var SHORT_UNITS = { s: 1e3, m: 60 * 1e3, h: 60 * 60 * 1e3 };
function parseShortDuration(value, where) {
  const match = typeof value === "string" ? /^\s*(\d+)\s*([smh])\s*$/i.exec(value) : null;
  const amount = Number(match?.[1]);
  const unit = SHORT_UNITS[match?.[2]?.toLowerCase() ?? ""];
  if (unit === void 0 || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new ConfigError(`${where} must be a duration such as 90s, 2m (minutes) or 1h`);
  }
  return amount * unit;
}
__name(parseShortDuration, "parseShortDuration");
var TAG_KEYS = ["route", "instructions", "model", "from", "chats", "retention", "priority"];
var TAG_FILE_KEYS = ["instructions-file", "triage", "delegate", "stranger", "actions"];
var OLD_TAG_TARGETS = {
  session: "agent",
  agent: "delegate",
  triage: "triage"
};
function parseTags(value, where, options2 = {}) {
  if (value === void 0 || value === null) {
    return [];
  }
  const map = expectMap(value, where);
  const watches = [];
  const seen = /* @__PURE__ */ new Set();
  for (const [name, entry] of Object.entries(map)) {
    const tag = normalizeTag(name);
    const at = `${where}.${name}`;
    if (tag === void 0) {
      throw new ConfigError(`${at}: a tag may contain only letters, digits and _ (at most 64)`);
    }
    if (seen.has(tag)) {
      throw new ConfigError(`${at}: #${tag} is configured twice (tags are case-insensitive)`);
    }
    seen.add(tag);
    watches.push(parseTagWatch(tag, entry ?? {}, at, options2));
  }
  return watches;
}
__name(parseTags, "parseTags");
function parseTagWatch(tag, value, where, options2 = {}) {
  const map = expectMap(value, where);
  if (map.to !== void 0) {
    const route = typeof map.to === "string" ? OLD_TAG_TARGETS[map.to] : void 0;
    throw new ConfigError(
      route !== void 0 ? `${where}: to: ${map.to} is now route: ${route}` : `${where}: to: is now route: (agent, delegate or triage)`
    );
  }
  rejectUnknownKeys(
    map,
    options2.files === true ? [...TAG_KEYS, ...TAG_FILE_KEYS] : TAG_KEYS,
    where
  );
  const readInstructions = /* @__PURE__ */ __name((file, at) => {
    const resolved = resolvePath(file, at, options2.baseDir);
    try {
      return readFileSync(resolved, "utf8");
    } catch (error) {
      throw new ConfigError(`${at}: cannot read ${resolved}: ${error.message}`);
    }
  }, "readInstructions");
  const watch = { tag, from: "all" };
  if (map.route !== void 0) {
    const spec = looseRouteSpecOf(map, where, {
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
  } else {
    const given = ["instructions", "instructions-file", "model", "triage", "delegate"].find(
      (key) => map[key] !== void 0
    );
    if (given !== void 0) {
      throw new ConfigError(`${where}.${given} needs route: triage or route: delegate`);
    }
  }
  if (map.from !== void 0) {
    if (typeof map.from !== "string" || !TAG_FROM.includes(map.from)) {
      throw new ConfigError(`${where}.from must be one of ${TAG_FROM.join(", ")}`);
    }
    watch.from = map.from;
  }
  if (map.chats !== void 0) {
    if (!Array.isArray(map.chats) || map.chats.length === 0 || !map.chats.every((chat) => typeof chat === "number" && Number.isSafeInteger(chat))) {
      throw new ConfigError(`${where}.chats must be a non-empty list of numeric chat ids`);
    }
    watch.chats = [...new Set(map.chats)];
  }
  if (map.retention !== void 0) {
    watch.retention = map.retention === "forever" ? "forever" : parseDuration(map.retention, `${where}.retention`);
  }
  if (map.priority !== void 0) {
    if (typeof map.priority !== "number" || !Number.isSafeInteger(map.priority)) {
      throw new ConfigError(`${where}.priority must be a whole number`);
    }
    watch.priority = map.priority;
  }
  if (map.stranger !== void 0) {
    watch.stranger = parseTagStranger(map.stranger, `${where}.stranger`, readInstructions);
  }
  if (map.actions !== void 0) {
    if (watch.chats === void 0) {
      throw new ConfigError(
        `${where}.actions needs chats: a topic id belongs to a group, so list the group`
      );
    }
    watch.actions = parseTagActions(map.actions, `${where}.actions`);
  }
  return watch;
}
__name(parseTagWatch, "parseTagWatch");
function routeKeysOf(map) {
  const spec = {};
  for (const key of ROUTE_SPEC_KEYS) {
    if (map[key] !== void 0) {
      spec[key] = map[key];
    }
  }
  return spec;
}
__name(routeKeysOf, "routeKeysOf");
function asConfigError(parse3) {
  try {
    return parse3();
  } catch (error) {
    if (error instanceof RouteError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
}
__name(asConfigError, "asConfigError");
function looseRouteSpecOf(map, where, options2) {
  return asConfigError(() => parseLooseRouteSpec(routeKeysOf(map), where, options2));
}
__name(looseRouteSpecOf, "looseRouteSpecOf");
function parseTagStranger(value, where, readInstructions) {
  if (value === "off") {
    return {};
  }
  const map = expectMap(value, where);
  if (map.to !== void 0) {
    throw new ConfigError(`${where}: to: is now route: (only triage for strangers)`);
  }
  rejectUnknownKeys(map, [...ROUTE_SPEC_KEYS], where);
  const spec = looseRouteSpecOf(map, where, {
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
    ...definition?.model !== void 0 && { model: definition.model }
  };
}
__name(parseTagStranger, "parseTagStranger");
function parseTagActions(value, where) {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["move-to-topic", "moved-note"], where);
  const topic = map["move-to-topic"];
  if (typeof topic !== "number" || !Number.isSafeInteger(topic) || topic <= 0) {
    throw new ConfigError(`${where}.move-to-topic must be a forum topic's thread id`);
  }
  const note = map["moved-note"] ?? "ephemeral";
  if (typeof note !== "string" || !MOVED_NOTES.includes(note)) {
    throw new ConfigError(`${where}.moved-note must be one of ${MOVED_NOTES.join(", ")}`);
  }
  return { moveToTopic: topic, movedNote: note };
}
__name(parseTagActions, "parseTagActions");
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
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["cooldown", ...ALERT_KINDS], where);
  const kinds = { ...DEFAULT_ALERTS.kinds };
  for (const kind of ALERT_KINDS) {
    const on = map[kind];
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
    cooldownMs: map.cooldown === void 0 ? DEFAULT_ALERTS.cooldownMs : parseShortDuration(map.cooldown, `${where}.cooldown`)
  };
}
__name(parseAlerts, "parseAlerts");
function parsePeerLimits(value, where) {
  if (value === void 0 || value === null) {
    return DEFAULT_PEER_LIMITS;
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["rate-per-minute", "max-chain"], where);
  const count = /* @__PURE__ */ __name((key, fallback) => {
    const n = map[key];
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
function parseStrangers(value, where) {
  if (value === void 0 || value === null) {
    return DEFAULT_STRANGERS;
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["route", "refusal", "rate-per-hour", "ask-owner", "groups"], where);
  const base = parseStrangerRules(map, DEFAULT_STRANGERS, where);
  const groups = /* @__PURE__ */ new Map();
  if (map.groups !== void 0 && map.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap(map.groups, `${where}.groups`))) {
      const chatId = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId) || chatId >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap(entry, at);
      rejectUnknownKeys(rules, ["route", "refusal", "rate-per-hour"], at);
      groups.set(chatId, parseStrangerRules(rules, base, at));
    }
  }
  return {
    ...base,
    askOwner: optionalBoolean(map["ask-owner"], `${where}.ask-owner`) ?? DEFAULT_STRANGERS.askOwner,
    groups
  };
}
__name(parseStrangers, "parseStrangers");
function parseStrangerRules(map, fallback, where) {
  const route = map.route ?? fallback.route;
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
  const refusal = map.refusal ?? fallback.refusal;
  if (refusal !== void 0 && (typeof refusal !== "string" || refusal.trim() === "")) {
    throw new ConfigError(`${where}.refusal must be a non-empty text`);
  }
  const rate = map["rate-per-hour"] ?? fallback.ratePerHour;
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
function parseBoosts(value, where) {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, [...BOOST_RULE_KEYS, "groups"], where);
  const hasDefault = Object.keys(map).some((key) => key !== "groups");
  const base = parseBoostRules(map, void 0, where);
  const groups = /* @__PURE__ */ new Map();
  if (map.groups !== void 0 && map.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap(map.groups, `${where}.groups`))) {
      const chatId = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId) || chatId >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap(entry, at);
      rejectUnknownKeys(rules, BOOST_RULE_KEYS, at);
      groups.set(chatId, parseBoostRules(rules, hasDefault ? base : void 0, at));
    }
  }
  return { ...hasDefault && { default: base }, groups };
}
__name(parseBoosts, "parseBoosts");
function parseBoostRules(map, fallback, where) {
  let thanks = fallback?.thanks;
  if ("thanks" in map) {
    const entry = map.thanks;
    thanks = entry === "off" || entry === false || entry === null ? void 0 : parseBoostThanks(entry, `${where}.thanks`);
  }
  let notifyOwner = fallback?.notifyOwner ?? false;
  if (map["notify-owner"] !== void 0) {
    if (typeof map["notify-owner"] !== "boolean") {
      throw new ConfigError(`${where}.notify-owner must be true or false`);
    }
    notifyOwner = map["notify-owner"];
  }
  return { ...thanks !== void 0 && { thanks }, notifyOwner };
}
__name(parseBoostRules, "parseBoostRules");
function parseBoostThanks(value, where) {
  const map = typeof value === "string" ? { text: value } : expectMap(value, where);
  rejectUnknownKeys(map, BOOST_THANKS_KEYS, where);
  const spec = asConfigError(
    () => parseRouteSpec(map, where, {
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
  if (typeof map.text !== "string" || map.text.trim() === "") {
    throw new ConfigError(`${where}.text must be a non-empty text`);
  }
  const unknown = unknownPlaceholders(map.text, BOOST_PLACEHOLDERS);
  if (unknown.length > 0) {
    const known = BOOST_PLACEHOLDERS.map((p) => `{${p}}`).join(", ");
    throw new ConfigError(`${where}.text: unknown placeholder {${unknown[0]}}; known: ${known}`);
  }
  const format = map.format;
  if (format !== void 0 && format !== "plain" && format !== "markdown" && format !== "html") {
    throw new ConfigError(`${where}.format must be plain, markdown or html`);
  }
  const visibility = map.visibility ?? "ephemeral";
  if (visibility !== "public" && visibility !== "ephemeral") {
    throw new ConfigError(`${where}.visibility must be public or ephemeral`);
  }
  if (map.topic !== void 0 && (typeof map.topic !== "number" || !Number.isSafeInteger(map.topic) || map.topic <= 0)) {
    throw new ConfigError(`${where}.topic must be a forum topic's thread id`);
  }
  return {
    ...spec,
    text: map.text.trim(),
    ...format !== void 0 && { format },
    visibility,
    ...typeof map.topic === "number" && { topic: map.topic }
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
function parseWelcome(value, where, baseDir) {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, [...WELCOME_LEVELS, ...WELCOME_RULE_KEYS, "groups"], where);
  const hasDefault = Object.keys(map).some((key) => key !== "groups");
  const base = parseWelcomeRules(map, void 0, where, baseDir);
  const groups = /* @__PURE__ */ new Map();
  if (map.groups !== void 0 && map.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap(map.groups, `${where}.groups`))) {
      const chatId = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId) || chatId >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap(entry, at);
      rejectUnknownKeys(rules, [...WELCOME_LEVELS, ...WELCOME_RULE_KEYS], at);
      groups.set(chatId, parseWelcomeRules(rules, hasDefault ? base : void 0, at, baseDir));
    }
  }
  return { ...hasDefault && { default: base }, groups };
}
__name(parseWelcome, "parseWelcome");
function parseWelcomeRules(map, fallback, where, baseDir) {
  const levels = new Map(fallback?.levels ?? []);
  for (const level of WELCOME_LEVELS) {
    if (!(level in map)) {
      continue;
    }
    const entry = map[level];
    if (entry === "off" || entry === false || entry === null) {
      levels.delete(level);
      continue;
    }
    levels.set(level, parseWelcomeAnswer(entry, `${where}.${level}`, baseDir));
  }
  let topic = fallback?.topic;
  if (map.topic !== void 0) {
    if (typeof map.topic !== "number" || !Number.isSafeInteger(map.topic) || map.topic <= 0) {
      throw new ConfigError(`${where}.topic must be a forum topic's thread id`);
    }
    topic = map.topic;
  }
  const visibility = parseWelcomeVisibility(map.visibility, `${where}.visibility`) ?? fallback?.visibility ?? "public";
  let retentionMs = fallback?.retentionMs;
  if (map.retention !== void 0) {
    retentionMs = parseWelcomeRetention(map.retention, `${where}.retention`);
  }
  let maxPerMinute = fallback?.maxPerMinute ?? DEFAULT_WELCOME_MAX_PER_MINUTE;
  if (map["max-per-minute"] !== void 0) {
    const max = map["max-per-minute"];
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
function parseWelcomeVisibility(value, where) {
  if (value === void 0) {
    return void 0;
  }
  if (value !== "public" && value !== "ephemeral") {
    throw new ConfigError(`${where} must be public or ephemeral`);
  }
  return value;
}
__name(parseWelcomeVisibility, "parseWelcomeVisibility");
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
__name(parseWelcomeRetention, "parseWelcomeRetention");
function parseWelcomePhotos(map, where, baseDir) {
  if (map.photo !== void 0 && map.photos !== void 0) {
    throw new ConfigError(`${where}: set photo or photos, not both`);
  }
  let list = [];
  if (map.photo !== void 0) {
    list = [map.photo];
  } else if (map.photos !== void 0) {
    if (!Array.isArray(map.photos) || map.photos.length === 0) {
      throw new ConfigError(`${where}.photos must be a list of paths`);
    }
    list = map.photos;
  }
  return list.map((photo, i) => {
    const at = map.photo !== void 0 ? `${where}.photo` : `${where}.photos[${i}]`;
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
function parseWelcomeRoute(map, where, baseDir) {
  try {
    return parseRouteSpec(map, where, {
      allowed: WELCOME_ROUTES,
      default: "deterministic",
      refused: { agent: "welcomes never reach the main session; use delegate for a helper agent" },
      readInstructions: /* @__PURE__ */ __name((value, at) => readInstructionsFile(value, at, baseDir), "readInstructions")
    });
  } catch (error) {
    if (error instanceof RouteError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
}
__name(parseWelcomeRoute, "parseWelcomeRoute");
function readInstructionsFile(value, where, baseDir) {
  const file = resolvePath(value, where, baseDir);
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    throw new ConfigError(`${where}: cannot read ${file}: ${error.message}`);
  }
}
__name(readInstructionsFile, "readInstructionsFile");
function parseWelcomeSources(value, level, where, baseDir) {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, [...WELCOME_SOURCE_KEYS], where);
  const sources = /* @__PURE__ */ new Map();
  for (const key of WELCOME_SOURCE_KEYS) {
    if (!(key in map)) {
      continue;
    }
    const entry = map[key];
    const at = `${where}.${key}`;
    if (entry === "off" || entry === false || entry === null) {
      sources.set(key, "off");
      continue;
    }
    const own = expectMap(entry, at);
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
function parseWelcomeAnswer(value, where, baseDir) {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, WELCOME_ANSWER_KEYS, where);
  const sources = map.sources === void 0 ? void 0 : parseWelcomeSources(map.sources, map, `${where}.sources`, baseDir);
  const spec = parseWelcomeRoute(map, where, baseDir);
  let text2;
  if (map.text !== void 0) {
    if (typeof map.text !== "string" || map.text.trim() === "") {
      throw new ConfigError(`${where}.text must be a non-empty text`);
    }
    const unknown = unknownPlaceholders(map.text);
    if (unknown.length > 0) {
      const known = WELCOME_PLACEHOLDERS.map((p) => `{${p}}`).join(", ");
      throw new ConfigError(`${where}.text: unknown placeholder {${unknown[0]}}; known: ${known}`);
    }
    text2 = map.text.trim();
  }
  const format = map.format;
  if (format !== void 0 && format !== "plain" && format !== "markdown" && format !== "html") {
    throw new ConfigError(`${where}.format must be plain, markdown or html`);
  }
  const photos = parseWelcomePhotos(map, where, baseDir);
  const mode = map.mode ?? "alternate";
  if (mode !== "alternate" && mode !== "album") {
    throw new ConfigError(`${where}.mode must be alternate or album`);
  }
  if (mode === "album" && photos.length > 10) {
    throw new ConfigError(`${where}.photos: an album holds at most 10 pictures`);
  }
  if (spec.route === "deterministic" && text2 === void 0 && photos.length === 0) {
    throw new ConfigError(`${where}: a deterministic welcome needs text or a photo`);
  }
  const visibility = parseWelcomeVisibility(map.visibility, `${where}.visibility`);
  return {
    ...spec,
    ...text2 !== void 0 && { text: text2 },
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
function parseGuard(value, where, baseDir) {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, [...WELCOME_LEVELS, ...GUARD_RULE_KEYS, "groups"], where);
  const hasDefault = Object.keys(map).some((key) => key !== "groups");
  const base = parseGuardRules(map, void 0, where, baseDir);
  const groups = /* @__PURE__ */ new Map();
  if (map.groups !== void 0 && map.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap(map.groups, `${where}.groups`))) {
      const chatId = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId) || chatId >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap(entry, at);
      rejectUnknownKeys(rules, [...WELCOME_LEVELS, ...GUARD_RULE_KEYS], at);
      groups.set(chatId, parseGuardRules(rules, hasDefault ? base : void 0, at, baseDir));
    }
  }
  return { ...hasDefault && { default: base }, groups };
}
__name(parseGuard, "parseGuard");
function parseGuardRules(map, fallback, where, baseDir) {
  const levels = new Map(fallback?.levels ?? []);
  for (const level of WELCOME_LEVELS) {
    if (level in map) {
      levels.set(level, parseGuardAnswer(map[level], `${where}.${level}`, baseDir));
    }
  }
  let notifyOwner = fallback?.notifyOwner ?? "queued";
  const notify = map["notify-owner"];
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
  if (map["notify-sound"] !== void 0) {
    if (typeof map["notify-sound"] !== "boolean") {
      throw new ConfigError(`${where}.notify-sound must be true or false`);
    }
    notifySound = map["notify-sound"];
  }
  let maxPerMinute = fallback?.maxPerMinute ?? DEFAULT_GUARD_MAX_PER_MINUTE;
  if (map["max-per-minute"] !== void 0) {
    const max = map["max-per-minute"];
    if (typeof max !== "number" || !Number.isSafeInteger(max) || max <= 0) {
      throw new ConfigError(`${where}.max-per-minute must be a positive whole number`);
    }
    maxPerMinute = max;
  }
  return { levels, notifyOwner, notifySound, maxPerMinute };
}
__name(parseGuardRules, "parseGuardRules");
function parseGuardDecision(value, where) {
  if (typeof value !== "string" || !GUARD_DECISIONS.includes(value)) {
    throw new ConfigError(`${where} must be one of ${GUARD_DECISIONS.join(", ")}`);
  }
  return value;
}
__name(parseGuardDecision, "parseGuardDecision");
function parseGuardAnswer(value, where, baseDir, nested = false) {
  if (typeof value === "string") {
    return { route: "deterministic", decision: parseGuardDecision(value, where) };
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, GUARD_ANSWER_KEYS, where);
  let spec;
  try {
    spec = parseRouteSpec(map, where, {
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
  if (spec.route === "deterministic" && map.decision === void 0) {
    throw new ConfigError(
      `${where}: a deterministic guard needs a decision (approve, decline or queue)`
    );
  }
  const decision = map.decision === void 0 ? "queue" : parseGuardDecision(map.decision, `${where}.decision`);
  let sources;
  if (map.sources !== void 0) {
    if (nested) {
      throw new ConfigError(`${where}: sources cannot be nested`);
    }
    const own = expectMap(map.sources, `${where}.sources`);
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
var WATCH_KEYS = ["github"];
var GITHUB_WATCH_KEYS = ["interval", "budget", "repos"];
var REPO_WATCH_KEYS = ["events", "chat", "topic", "text", "format", ...ROUTE_SPEC_KEYS];
var REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
function parseWatch(value, where, baseDir) {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, WATCH_KEYS, where);
  if (map.github === void 0 || map.github === null) {
    return {};
  }
  return { github: parseGithubWatch(map.github, `${where}.github`, baseDir) };
}
__name(parseWatch, "parseWatch");
function parseGithubWatch(value, where, baseDir) {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, GITHUB_WATCH_KEYS, where);
  const intervalMs = map.interval === void 0 ? DEFAULT_WATCH_INTERVAL_MS : parseShortDuration(map.interval, `${where}.interval`);
  if (intervalMs < MIN_WATCH_INTERVAL_MS) {
    throw new ConfigError(`${where}.interval must be at least 1m`);
  }
  const repos = [];
  const entries = map.repos === void 0 ? {} : expectMap(map.repos, `${where}.repos`);
  for (const [name, entry] of Object.entries(entries)) {
    const at = `${where}.repos.${name}`;
    if (!REPO_NAME.test(name)) {
      throw new ConfigError(`${at}: repositories are keyed by owner/name`);
    }
    const repo = name.toLowerCase();
    if (repos.some((watch) => watch.repo === repo)) {
      throw new ConfigError(`${at}: ${repo} is listed twice`);
    }
    repos.push(parseRepoWatch(repo, entry === null ? {} : expectMap(entry, at), at, baseDir));
  }
  if (repos.length === 0) {
    throw new ConfigError(`${where}.repos must list at least one owner/name`);
  }
  const budget = map.budget ?? DEFAULT_GITHUB_BUDGET_PER_HOUR;
  if (typeof budget !== "number" || !Number.isSafeInteger(budget) || budget <= 0 || budget > GITHUB_ANONYMOUS_LIMIT_PER_HOUR) {
    throw new ConfigError(
      `${where}.budget must be a number of requests an hour, 1 to ${GITHUB_ANONYMOUS_LIMIT_PER_HOUR} (GitHub's limit without a token)`
    );
  }
  return { intervalMs, budgetPerHour: budget, repos };
}
__name(parseGithubWatch, "parseGithubWatch");
function parseRepoWatch(repo, map, where, baseDir) {
  rejectUnknownKeys(map, REPO_WATCH_KEYS, where);
  const spec = asConfigError(
    () => parseRouteSpec(map, where, {
      allowed: ["agent", "delegate", "triage", "deterministic"],
      default: "agent",
      readInstructions: /* @__PURE__ */ __name((v, at) => readInstructionsFile(v, at, baseDir), "readInstructions")
    })
  );
  let events = [...GITHUB_EVENTS];
  if (map.events !== void 0) {
    if (!Array.isArray(map.events) || map.events.length === 0) {
      throw new ConfigError(`${where}.events must list events: ${GITHUB_EVENTS.join(", ")}`);
    }
    events = [];
    for (const event of map.events) {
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
  const chat = map.chat;
  if (chat !== void 0 && (typeof chat !== "number" || !Number.isSafeInteger(chat))) {
    throw new ConfigError(`${where}.chat must be a chat id`);
  }
  const topic = map.topic;
  if (topic !== void 0 && (typeof topic !== "number" || !Number.isSafeInteger(topic) || topic <= 0)) {
    throw new ConfigError(`${where}.topic must be a forum topic's thread id`);
  }
  if (topic !== void 0 && chat === void 0) {
    throw new ConfigError(`${where}.topic needs chat`);
  }
  if (spec.route === "deterministic" && chat === void 0) {
    throw new ConfigError(`${where}: a deterministic watch posts to a chat; set chat`);
  }
  if (spec.route !== "deterministic" && (map.text !== void 0 || map.format !== void 0)) {
    throw new ConfigError(`${where}: text and format apply only to route deterministic`);
  }
  const text2 = map.text ?? DEFAULT_WATCH_TEXT;
  if (typeof text2 !== "string" || text2.trim() === "") {
    throw new ConfigError(`${where}.text must be a non-empty text`);
  }
  const unknown = unknownPlaceholders(text2, WATCH_PLACEHOLDERS);
  if (unknown.length > 0) {
    const known = WATCH_PLACEHOLDERS.map((p) => `{${p}}`).join(", ");
    throw new ConfigError(`${where}.text: unknown placeholder {${unknown[0]}}; known: ${known}`);
  }
  const format = map.format;
  if (format !== void 0 && format !== "plain" && format !== "markdown" && format !== "html") {
    throw new ConfigError(`${where}.format must be plain, markdown or html`);
  }
  return {
    ...spec,
    repo,
    events,
    ...typeof chat === "number" && { chat },
    ...typeof topic === "number" && { topic },
    text: text2.trim(),
    ...format !== void 0 && { format }
  };
}
__name(parseRepoWatch, "parseRepoWatch");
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
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["enabled", "pin", "disconnected-after"], where);
  const after = map["disconnected-after"];
  return {
    enabled: optionalBoolean(map.enabled, `${where}.enabled`) ?? true,
    pin: optionalBoolean(map.pin, `${where}.pin`) ?? DEFAULT_STATUS_MESSAGE.pin,
    disconnectedAfterMs: after === void 0 ? DEFAULT_STATUS_MESSAGE.disconnectedAfterMs : after === 0 || after === "0" || after === false || after === "off" ? 0 : parseShortDuration(after, `${where}.disconnected-after`)
  };
}
__name(parseStatusMessage, "parseStatusMessage");
function parseStaleAfter(value, where) {
  if (value === 0 || value === "0" || value === false || value === "off") {
    return 0;
  }
  return parseShortDuration(value, where);
}
__name(parseStaleAfter, "parseStaleAfter");
var MANAGED_KEYS = ["venv", "model", "device", "gpu-libraries", "language"];
var BEHAVIOUR_KEYS = ["auto", "video-notes", "max-duration", "timeout"];
function parseTranscribe(value, where, baseDir) {
  const map = value === null ? {} : expectMap(value, where);
  rejectUnknownKeys(map, ["command", ...MANAGED_KEYS, ...BEHAVIOUR_KEYS], where);
  const behaviour = {
    ...map.auto !== void 0 && map.auto !== false && { autoMaxMs: parseShortDuration(map.auto, `${where}.auto`) },
    videoNotes: optionalBoolean(map["video-notes"], `${where}.video-notes`) ?? false,
    maxDurationMs: map["max-duration"] === void 0 ? DEFAULT_TRANSCRIBE_MAX_DURATION_MS : parseShortDuration(map["max-duration"], `${where}.max-duration`),
    timeoutMs: map.timeout === void 0 ? DEFAULT_TRANSCRIBE_TIMEOUT_MS : parseShortDuration(map.timeout, `${where}.timeout`)
  };
  if (map.command !== void 0) {
    const managed = MANAGED_KEYS.filter((key) => map[key] !== void 0);
    if (managed.length > 0) {
      throw new ConfigError(
        `${where}: command replaces the managed environment; drop ${managed.join(", ")}`
      );
    }
    const command = map.command;
    if (!Array.isArray(command) || command.length === 0 || !command.every((arg) => typeof arg === "string" && arg !== "")) {
      throw new ConfigError(`${where}.command must be a list: the program, then its arguments`);
    }
    if (!command.some((arg) => arg.includes("{input}"))) {
      throw new ConfigError(`${where}.command must pass the audio file as {input}`);
    }
    const [program, ...args] = command;
    return { kind: "command", command: [expandHome(program), ...args], ...behaviour };
  }
  const venv = map.venv ?? DEFAULT_TRANSCRIBE_VENV;
  if (typeof venv !== "string" || venv.trim() === "") {
    throw new ConfigError(`${where}.venv must be a folder`);
  }
  const model = map.model ?? DEFAULT_TRANSCRIBE_MODEL;
  if (typeof model !== "string" || !/^[\w./-]{1,200}$/.test(model)) {
    throw new ConfigError(`${where}.model must be a model name such as large-v3-turbo or small`);
  }
  const device = map.device ?? "auto";
  if (device !== "auto" && device !== "cuda" && device !== "cpu") {
    throw new ConfigError(`${where}.device must be auto, cuda or cpu`);
  }
  const gpu = map["gpu-libraries"] ?? "auto";
  if (gpu !== "auto" && typeof gpu !== "boolean") {
    throw new ConfigError(`${where}.gpu-libraries must be auto, true or false`);
  }
  const language = map.language;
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
function optionalBoolean(value, where) {
  if (value !== void 0 && typeof value !== "boolean") {
    throw new ConfigError(`${where} must be true or false`);
  }
  return value;
}
__name(optionalBoolean, "optionalBoolean");
function expandHome(file) {
  return file === "~" || file.startsWith("~/") ? path.join(homedir(), file.slice(1)) : file;
}
__name(expandHome, "expandHome");
function expectBot(value, bots, where) {
  if (typeof value !== "string" || !bots.has(value)) {
    throw new ConfigError(`${where} must name a bot configured under telegram`);
  }
}
__name(expectBot, "expectBot");
function resolvePath(value, where, baseDir) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${where} must be a path`);
  }
  const expanded = expandHome(value.trim());
  if (path.isAbsolute(expanded)) {
    return path.resolve(expanded);
  }
  if (baseDir === void 0) {
    throw new ConfigError(`${where}: paths must be absolute or start with ~/`);
  }
  return path.resolve(baseDir, expanded);
}
__name(resolvePath, "resolvePath");
var SECRET_BOT_KEYS = ["api-key"];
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
  let text2;
  try {
    text2 = read(file);
  } catch (error) {
    throw new ConfigError(`${at}: cannot read ${file}: ${error.message}`);
  }
  let raw;
  try {
    raw = (0, import_yaml.parse)(text2);
  } catch (error) {
    const line = error.linePos?.[0]?.line;
    throw new ConfigError(`${file}: invalid YAML${line === void 0 ? "" : ` at line ${line}`}`);
  }
  const values2 = raw === null || raw === void 0 ? {} : expectMap(raw, file);
  for (const key of Object.keys(values2)) {
    if (SECRET_BOT_KEYS.includes(key)) {
      throw new ConfigError(`${file}: ${key} may not be in a settings file; keep it in ${source}`);
    }
    if (key === "settings") {
      throw new ConfigError(`${file}: a settings file may not point to another settings file`);
    }
    if (Object.hasOwn(own, key)) {
      throw new ConfigError(
        `${where}: ${key} is set both in ${source} and in ${file}; keep it in one place`
      );
    }
  }
  return {
    bot: { ...own, ...values2 },
    keys: new Set(Object.keys(values2)),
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
function botList(config) {
  return [...config.bots.keys()].join(", ");
}
__name(botList, "botList");

// src/shared/permission.ts
var MAX_TOOL_LENGTH = 200;
var MAX_PREVIEW_LENGTH = 4e3;
var MAX_AGENT_LENGTH = 100;
var MAX_WAIT_MS = 25e3;
var PERMISSION_CLOSE_REASONS = [
  "app",
  "cancelled",
  "ended"
];
var PermissionActionError = class extends Error {
  static {
    __name(this, "PermissionActionError");
  }
  name = "PermissionActionError";
};
function requestIdOf(record) {
  const requestId = record.requestId;
  if (typeof requestId !== "number" || !Number.isSafeInteger(requestId) || requestId <= 0) {
    throw new PermissionActionError("requestId must be a positive integer");
  }
  return requestId;
}
__name(requestIdOf, "requestIdOf");
function parsePermissionAction(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new PermissionActionError("action must be an object");
  }
  const record = value;
  switch (record.kind) {
    case "ask": {
      const { tool, preview, agent } = record;
      if (typeof tool !== "string" || tool.trim() === "" || tool.length > MAX_TOOL_LENGTH) {
        throw new PermissionActionError(
          `tool must be a tool name of at most ${MAX_TOOL_LENGTH} characters`
        );
      }
      if (typeof preview !== "string" || preview.length > MAX_PREVIEW_LENGTH) {
        throw new PermissionActionError(
          `preview must be a string of at most ${MAX_PREVIEW_LENGTH} characters`
        );
      }
      if (agent !== void 0 && (typeof agent !== "string" || agent.length > MAX_AGENT_LENGTH)) {
        throw new PermissionActionError(
          `agent must be a string of at most ${MAX_AGENT_LENGTH} characters`
        );
      }
      return {
        kind: "ask",
        tool: tool.trim(),
        preview,
        ...typeof agent === "string" && agent.trim() !== "" && { agent: agent.trim() }
      };
    }
    case "wait": {
      const requestId = requestIdOf(record);
      const waitMs = record.waitMs ?? 0;
      if (typeof waitMs !== "number" || !Number.isSafeInteger(waitMs) || waitMs < 0 || waitMs > MAX_WAIT_MS) {
        throw new PermissionActionError(`waitMs must be 0 to ${MAX_WAIT_MS} milliseconds`);
      }
      return { kind: "wait", requestId, waitMs };
    }
    case "close": {
      const requestId = requestIdOf(record);
      const reason = record.reason;
      if (typeof reason !== "string" || !PERMISSION_CLOSE_REASONS.includes(reason)) {
        throw new PermissionActionError(
          `reason must be one of ${PERMISSION_CLOSE_REASONS.join(", ")}`
        );
      }
      return { kind: "close", requestId, reason };
    }
    default:
      throw new PermissionActionError("kind must be ask, wait or close");
  }
}
__name(parsePermissionAction, "parsePermissionAction");

// src/shared/polls.ts
var POLL_LIMITS = {
  question: 300,
  options: 12,
  option: 100,
  explanation: 200,
  description: 1024,
  /** Telegram's longest open period (about 30 days), in seconds. */
  closeAfterSeconds: 2628e3
};
var PollSpecError = class extends Error {
  static {
    __name(this, "PollSpecError");
  }
  name = "PollSpecError";
};
function parsePollSpec(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new PollSpecError("poll must be an object");
  }
  const raw = value;
  const known = /* @__PURE__ */ new Set([
    "question",
    "options",
    "chatId",
    "threadId",
    "anonymous",
    "type",
    "multipleAnswers",
    "revoting",
    "shuffleOptions",
    "allowAddingOptions",
    "hideResultsUntilClosed",
    "correctOptions",
    "explanation",
    "description",
    "silent",
    "protectContent",
    "closeAfterMs",
    "minAnswers",
    "notifyVotes"
  ]);
  const unknown = Object.keys(raw).filter((key) => !known.has(key));
  if (unknown.length > 0) {
    throw new PollSpecError(`unknown poll setting(s): ${unknown.join(", ")}`);
  }
  const question = text(raw.question, "question", 1, POLL_LIMITS.question);
  if (!Array.isArray(raw.options) || raw.options.length < 1) {
    throw new PollSpecError("options must be a list of 1 to 12 texts");
  }
  if (raw.options.length > POLL_LIMITS.options) {
    throw new PollSpecError(`a poll has at most ${POLL_LIMITS.options} options`);
  }
  const options2 = raw.options.map(
    (option, index) => text(option, `option ${index + 1}`, 1, POLL_LIMITS.option)
  );
  const type = raw.type ?? "regular";
  if (type !== "regular" && type !== "quiz") {
    throw new PollSpecError("type must be regular or quiz");
  }
  const spec = { question, options: options2, type };
  for (const key of ["chatId", "threadId"]) {
    if (raw[key] !== void 0) {
      if (typeof raw[key] !== "number" || !Number.isSafeInteger(raw[key])) {
        throw new PollSpecError(`${key} must be an integer`);
      }
      spec[key] = raw[key];
    }
  }
  for (const key of [
    "anonymous",
    "multipleAnswers",
    "revoting",
    "shuffleOptions",
    "allowAddingOptions",
    "hideResultsUntilClosed",
    "silent",
    "protectContent",
    "notifyVotes"
  ]) {
    if (raw[key] !== void 0) {
      if (typeof raw[key] !== "boolean") {
        throw new PollSpecError(`${key} must be true or false`);
      }
      spec[key] = raw[key];
    }
  }
  if (raw.description !== void 0) {
    spec.description = text(raw.description, "description", 0, POLL_LIMITS.description);
  }
  if (raw.explanation !== void 0) {
    spec.explanation = text(raw.explanation, "explanation", 0, POLL_LIMITS.explanation);
    if ((spec.explanation.match(/\n/g) ?? []).length > 2) {
      throw new PollSpecError("explanation may have at most 2 line breaks");
    }
  }
  if (raw.correctOptions !== void 0) {
    if (!Array.isArray(raw.correctOptions) || raw.correctOptions.length === 0 || !raw.correctOptions.every(
      (index) => Number.isSafeInteger(index) && index >= 0 && index < options2.length
    )) {
      throw new PollSpecError("correct options must be indexes of the options (0-based)");
    }
    spec.correctOptions = [...new Set(raw.correctOptions)].sort((a, b) => a - b);
  }
  if (raw.closeAfterMs !== void 0) {
    const ms = raw.closeAfterMs;
    if (typeof ms !== "number" || !Number.isSafeInteger(ms) || ms < 5e3 || ms > POLL_LIMITS.closeAfterSeconds * 1e3) {
      throw new PollSpecError("close_after must be between 5 seconds and about 30 days");
    }
    spec.closeAfterMs = ms;
  }
  if (raw.minAnswers !== void 0) {
    if (typeof raw.minAnswers !== "number" || !Number.isSafeInteger(raw.minAnswers) || raw.minAnswers < 1) {
      throw new PollSpecError("min_answers must be a positive integer");
    }
    spec.minAnswers = raw.minAnswers;
  }
  if (spec.type === "quiz") {
    if (spec.correctOptions === void 0) {
      throw new PollSpecError("a quiz needs its correct option(s)");
    }
    if (spec.correctOptions.length > 1 && spec.multipleAnswers !== true) {
      throw new PollSpecError("several correct options need multiple_answers");
    }
  } else if (spec.correctOptions !== void 0 || spec.explanation !== void 0) {
    throw new PollSpecError("correct options and explanation are for quizzes only");
  }
  if (spec.allowAddingOptions === true && (spec.anonymous === true || spec.type === "quiz")) {
    throw new PollSpecError("adding options is not possible in anonymous polls or quizzes");
  }
  if (spec.notifyVotes === true && spec.anonymous === true) {
    throw new PollSpecError("anonymous polls report totals only, not individual votes");
  }
  if (options2.length < 2 && spec.allowAddingOptions !== true) {
    throw new PollSpecError("a poll needs at least 2 options, unless voters may add options");
  }
  return spec;
}
__name(parsePollSpec, "parsePollSpec");
function text(value, name, min, max) {
  if (typeof value !== "string") {
    throw new PollSpecError(`${name} must be a text`);
  }
  const trimmed = value.trim();
  if ([...trimmed].length < min || [...trimmed].length > max) {
    throw new PollSpecError(
      min > 0 ? `${name} must be ${min} to ${max} characters` : `${name} must be at most ${max} characters`
    );
  }
  return trimmed;
}
__name(text, "text");
var SPAN = /^\s*(\d+)\s*(s|sec|m|min|h|d|w)\s*$/i;
var SPAN_UNITS = {
  s: 1e3,
  sec: 1e3,
  m: 6e4,
  min: 6e4,
  h: 36e5,
  d: 864e5,
  w: 6048e5
};
function parsePollDuration(value) {
  const match = SPAN.exec(value);
  if (match === null) {
    throw new PollSpecError("close_after must be a span such as 30m, 2h or 3d");
  }
  return Number(match[1]) * SPAN_UNITS[(match[2] ?? "").toLowerCase()];
}
__name(parsePollDuration, "parsePollDuration");
function pollSpecFromTool(input) {
  const map = {
    question: "question",
    options: "options",
    chat_id: "chatId",
    thread_id: "threadId",
    anonymous: "anonymous",
    type: "type",
    multiple_answers: "multipleAnswers",
    revoting: "revoting",
    shuffle_options: "shuffleOptions",
    allow_adding_options: "allowAddingOptions",
    hide_results_until_closed: "hideResultsUntilClosed",
    correct_options: "correctOptions",
    explanation: "explanation",
    description: "description",
    silent: "silent",
    protect_content: "protectContent",
    min_answers: "minAnswers",
    notify_votes: "notifyVotes"
  };
  const spec = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === void 0 || value === null || key === "bot") {
      continue;
    }
    if (key === "close_after") {
      if (typeof value !== "string" && typeof value !== "number") {
        throw new PollSpecError("close_after must be a span such as 30m, 2h or 3d");
      }
      spec.closeAfterMs = typeof value === "number" ? value * 1e3 : parsePollDuration(String(value));
      continue;
    }
    const name = map[key];
    if (name === void 0) {
      throw new PollSpecError(`unknown poll setting: ${key}`);
    }
    spec[name] = value;
  }
  return parsePollSpec(spec);
}
__name(pollSpecFromTool, "pollSpecFromTool");

// src/shared/protocol.ts
var LIMITS = {
  sessionId: 256,
  label: 256,
  text: 64 * 1024
};
var PINS_ACTIONS = ["list", "refresh", "release", "delete"];
var MAX_HISTORY_MESSAGES = 200;
var MAX_SESSION_SETTINGS_BYTES = 64 * 1024;
var METER_ROUTES = ["agent", "triage", "delegate"];
var MAX_METER_MODELS = 16;
var MAX_METER_TOKENS = 1e12;
var USAGE_RANGES = ["today", "7d", "30d"];
var USAGE_BYS = ["model", "session", "route", "day"];
var ProtocolError = class extends Error {
  static {
    __name(this, "ProtocolError");
  }
  name = "ProtocolError";
};
var MAX_KEEP_MS = 10 * 366 * 24 * 60 * 60 * 1e3;
function parseMeter(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("meter must be an object");
  }
  const { route, models } = value;
  if (typeof route !== "string" || !METER_ROUTES.includes(route)) {
    throw new ProtocolError(`meter.route must be one of ${METER_ROUTES.join(", ")}`);
  }
  if (!Array.isArray(models) || models.length === 0 || models.length > MAX_METER_MODELS) {
    throw new ProtocolError(`meter.models must list 1 to ${MAX_METER_MODELS} models`);
  }
  return {
    route,
    models: models.map((entry, index) => parseMeterModel(entry, index))
  };
}
__name(parseMeter, "parseMeter");
var MODEL_ID = /^[\w.:@/[\]-]{1,128}$/;
function parseMeterModel(value, index) {
  const where = `meter.models[${index}]`;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError(`${where} must be an object`);
  }
  const record = value;
  const model = record.model;
  if (typeof model !== "string" || !MODEL_ID.test(model)) {
    throw new ProtocolError(`${where}.model must be a model id`);
  }
  const count = /* @__PURE__ */ __name((name) => {
    const n = record[name] ?? 0;
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0 || n > MAX_METER_TOKENS) {
      throw new ProtocolError(`${where}.${name} must be a whole number of tokens`);
    }
    return n;
  }, "count");
  return {
    model,
    input: count("input"),
    output: count("output"),
    cacheRead: count("cacheRead"),
    cacheWrite: count("cacheWrite")
  };
}
__name(parseMeterModel, "parseMeterModel");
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
  throw new ProtocolError("unknown message from sidecar");
}
__name(parseServerMessage, "parseServerMessage");
var MAX_DRAFT_ID = 2 ** 31 - 1;
var LOG_LEVEL_NAMES = ["debug", "info", "warn", "error"];
function stringList(value, where) {
  if (value === void 0) {
    return void 0;
  }
  if (!Array.isArray(value) || value.length > 20 || !value.every((v) => typeof v === "string" && v.length <= 100)) {
    throw new ProtocolError(`${where} must be a list of up to 20 short strings`);
  }
  return value;
}
__name(stringList, "stringList");
function parseLogsQuery(value) {
  if (value === void 0) {
    return {};
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("query must be an object");
  }
  const q = value;
  const out = {};
  for (const key of ["since", "until"]) {
    const v = optionalInteger(q, key);
    if (v !== void 0) {
      out[key] = v;
    }
  }
  if (q.level !== void 0) {
    if (typeof q.level !== "string" || !LOG_LEVEL_NAMES.includes(q.level)) {
      throw new ProtocolError(`level must be one of ${LOG_LEVEL_NAMES.join(", ")}`);
    }
    out.level = q.level;
  }
  const components = stringList(q.components, "components");
  if (components !== void 0) {
    out.components = components;
  }
  const events = stringList(q.events, "events");
  if (events !== void 0) {
    out.events = events;
  }
  const fields = stringList(q.fields, "fields");
  if (fields !== void 0) {
    out.fields = fields;
  }
  if (q.ids !== void 0) {
    if (q.ids === null || typeof q.ids !== "object" || Array.isArray(q.ids)) {
      throw new ProtocolError("ids must be an object");
    }
    const ids = q.ids;
    const chatId = optionalInteger(ids, "chatId");
    const userId = optionalInteger(ids, "userId");
    out.ids = {
      ...chatId !== void 0 && { chatId },
      ...userId !== void 0 && { userId },
      ...typeof ids.session === "string" && ids.session.length <= 200 && { session: ids.session },
      ...typeof ids.requestId === "string" && ids.requestId.length <= 200 && { requestId: ids.requestId }
    };
  }
  if (q.text !== void 0) {
    if (typeof q.text !== "string" || q.text.length > 200) {
      throw new ProtocolError("text must be a string of up to 200 characters");
    }
    out.text = q.text;
  }
  const limit = optionalInteger(q, "limit");
  if (limit !== void 0) {
    if (limit < 1) {
      throw new ProtocolError("limit must be a positive integer");
    }
    out.limit = limit;
  }
  if (q.cursor !== void 0) {
    if (typeof q.cursor !== "string" || q.cursor.length > 200) {
      throw new ProtocolError("cursor must be a string this tool returned");
    }
    out.cursor = q.cursor;
  }
  if (q.order !== void 0) {
    if (q.order !== "newest" && q.order !== "oldest") {
      throw new ProtocolError("order must be newest or oldest");
    }
    out.order = q.order;
  }
  if (q.mode !== void 0) {
    if (q.mode !== "records" && q.mode !== "summary" && q.mode !== "file") {
      throw new ProtocolError("mode must be records, summary or file");
    }
    out.mode = q.mode;
  }
  if (q.toDir !== void 0) {
    if (typeof q.toDir !== "string" || q.toDir.length > 4096) {
      throw new ProtocolError("toDir must be a directory path");
    }
    out.toDir = q.toDir;
  }
  return out;
}
__name(parseLogsQuery, "parseLogsQuery");
function optionalInteger(record, name) {
  const value = record[name];
  if (value === void 0) {
    return void 0;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new ProtocolError(`${name} must be an integer`);
  }
  return value;
}
__name(optionalInteger, "optionalInteger");

// src/shared/client.ts
var SidecarError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
  code;
  static {
    __name(this, "SidecarError");
  }
  name = "SidecarError";
};
var SidecarConnection = class _SidecarConnection {
  static {
    __name(this, "SidecarConnection");
  }
  #socket;
  #pending = /* @__PURE__ */ new Map();
  #eventListeners = [];
  #closeListeners = [];
  #nextId = 1;
  #closed = false;
  constructor(socket) {
    this.#socket = socket;
    socket.setEncoding("utf8");
    const decoder = new NdjsonDecoder();
    socket.on("data", (chunk) => {
      try {
        for (const value of decoder.push(chunk)) {
          this.#dispatch(value);
        }
      } catch {
        socket.destroy();
      }
    });
    socket.on("error", () => {
    });
    socket.on("close", () => this.#onClose());
  }
  /** Connects to a sidecar socket; rejects if nothing is listening there. */
  static connect(socketPath) {
    return new Promise((resolve, reject) => {
      const socket = connect(socketPath);
      socket.once("connect", () => {
        socket.off("error", reject);
        resolve(new _SidecarConnection(socket));
      });
      socket.once("error", reject);
    });
  }
  /** Sends a request and resolves with the sidecar's reply, or rejects with a {@link SidecarError}. */
  request(body) {
    if (this.#closed) {
      return Promise.reject(new Error("connection to the sidecar is closed"));
    }
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#socket.write(encode({ ...body, id }));
    });
  }
  /** Listens for events the sidecar pushes (to a registered bridge). */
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
      for (const listener of this.#eventListeners) {
        listener(message.event);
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
        ...message.health !== void 0 && { health: message.health },
        ...message.metrics !== void 0 && { metrics: message.metrics },
        ...message.tags !== void 0 && { tags: message.tags },
        ...message.settings !== void 0 && { settings: message.settings },
        ...message.info !== void 0 && { info: message.info },
        ...message.history !== void 0 && { history: message.history },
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
        ...message.presses !== void 0 && { presses: message.presses },
        ...message.usage !== void 0 && { usage: message.usage },
        ...message.admin !== void 0 && { admin: message.admin },
        ...message.access !== void 0 && { access: message.access },
        ...message.bots !== void 0 && { bots: message.bots },
        ...message.widget !== void 0 && { widget: message.widget },
        ...message.own !== void 0 && { own: message.own },
        ...message.permission !== void 0 && { permission: message.permission },
        ...message.welcome !== void 0 && { welcome: message.welcome },
        ...message.guard !== void 0 && { guard: message.guard }
      });
    } else {
      pending.reject(new SidecarError(message.error, message.message));
    }
  }
  #onClose() {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    for (const { reject } of this.#pending.values()) {
      reject(new Error("connection to the sidecar closed"));
    }
    this.#pending.clear();
    for (const listener of this.#closeListeners) {
      listener();
    }
  }
};

// src/shared/doctor.ts
import { constants } from "node:fs";
import { access, lstat, readdir, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import path4 from "node:path";

// src/shared/scope.ts
import { existsSync } from "node:fs";
import path2 from "node:path";
var SCOPE_PREFIX = "teleclaude-sidecar-";
function escapeUnitName(text2) {
  let out = "";
  const bytes2 = Buffer.from(text2, "utf8");
  for (let i = 0; i < bytes2.length; i++) {
    const byte = bytes2[i];
    const char = String.fromCharCode(byte);
    if (/[A-Za-z0-9:_]/.test(char) || char === "." && i > 0) {
      out += char;
    } else if (char === "/") {
      out += "-";
    } else {
      out += `\\x${byte.toString(16).padStart(2, "0")}`;
    }
  }
  return out;
}
__name(escapeUnitName, "escapeUnitName");
function sidecarScopeUnit(bot) {
  return `${SCOPE_PREFIX}${escapeUnitName(bot)}.scope`;
}
__name(sidecarScopeUnit, "sidecarScopeUnit");
var realHost = /* @__PURE__ */ __name(() => ({
  platform: process.platform,
  env: process.env,
  exists: existsSync
}), "realHost");
function canUseScope(host = realHost()) {
  if (host.platform !== "linux" || !host.exists("/run/systemd/system")) {
    return false;
  }
  if (host.env.DBUS_SESSION_BUS_ADDRESS) {
    return true;
  }
  const runtime = host.env.XDG_RUNTIME_DIR;
  return runtime !== void 0 && runtime !== "" && host.exists(path2.join(runtime, "bus"));
}
__name(canUseScope, "canUseScope");

// src/shared/version.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import path3 from "node:path";
import { fileURLToPath } from "node:url";
function readBuild(fromFile = fileURLToPath(import.meta.url)) {
  const root = pluginRoot(fromFile);
  return root === void 0 ? { version: "unknown" } : buildIn(root, path3.join(root, ".claude-plugin", "plugin.json"));
}
__name(readBuild, "readBuild");
function pluginRoot(fromFile = fileURLToPath(import.meta.url)) {
  let dir = path3.dirname(fromFile);
  for (let level = 0; level < 5; level++) {
    if (existsSync2(path3.join(dir, ".claude-plugin", "plugin.json"))) {
      return dir;
    }
    dir = path3.dirname(dir);
  }
  return void 0;
}
__name(pluginRoot, "pluginRoot");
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
    const release = readFileSync2(path3.join(root, "RELEASE"), "utf8");
    const match = /built from ([0-9a-f]{7,})/.exec(release);
    if (match !== null) {
      return { version, source: match[1].slice(0, 12) };
    }
  } catch {
  }
  return { version };
}
__name(buildIn, "buildIn");
function buildLabel(build) {
  return build.source === void 0 ? build.version : `${build.version} (${build.source})`;
}
__name(buildLabel, "buildLabel");

// src/shared/upgrade.ts
function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left === void 0 || right === void 0) {
    return void 0;
  }
  for (let i = 0; i < 3; i++) {
    const diff = left.core[i] - right.core[i];
    if (diff !== 0) {
      return Math.sign(diff);
    }
  }
  return comparePrerelease(left.pre, right.pre);
}
__name(compareVersions, "compareVersions");
function parseVersion(text2) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    text2.trim()
  );
  if (match === null) {
    return void 0;
  }
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] === void 0 ? [] : match[4].split(".")
  };
}
__name(parseVersion, "parseVersion");
function comparePrerelease(a, b) {
  if (a.length === 0 || b.length === 0) {
    return Math.sign(b.length - a.length);
  }
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) {
      continue;
    }
    const xNum = /^\d+$/.test(x);
    const yNum = /^\d+$/.test(y);
    if (xNum && yNum) {
      return Math.sign(Number(x) - Number(y));
    }
    if (xNum !== yNum) {
      return xNum ? -1 : 1;
    }
    return x < y ? -1 : 1;
  }
  return Math.sign(a.length - b.length);
}
__name(comparePrerelease, "comparePrerelease");
function shouldUpgrade(own, status, ownInstalledAt) {
  if (status.version === void 0) {
    return false;
  }
  const order = compareVersions(own.version, status.version);
  if (order === void 0 || order < 0) {
    return false;
  }
  if (order > 0) {
    return true;
  }
  return own.source !== status.source && ownInstalledAt !== void 0 && status.startedAt !== void 0 && status.startedAt < ownInstalledAt;
}
__name(shouldUpgrade, "shouldUpgrade");

// src/shared/doctor.ts
var REQUIRED_NODE_MAJOR = 24;
var BUNDLES = ["sidecar.mjs", "bridge.mjs", "ctl.mjs"];
var STALE_START_MS = 7 * 24 * 60 * 60 * 1e3;
var RANK = { pass: 0, warn: 1, fail: 2 };
async function runDoctor(deps) {
  const checks = [];
  const config = await checkConfig(deps, checks);
  checks.push(checkNode(deps.nodeVersion));
  checks.push(await checkBuild(deps.pluginRoot, deps.build));
  checks.push(await checkPrivateDir("runtime folder", deps.runtimeDir, deps.uid));
  checks.push(await checkPrivateDir("data folder", deps.dataDir, deps.uid));
  checks.push(await checkStartupLog(deps.startupLog, deps.now()));
  if (config !== void 0) {
    const bots = [...config.bots.values()].filter(
      (bot) => deps.only === void 0 || bot.name === deps.only
    );
    if (deps.only !== void 0 && bots.length === 0) {
      checks.push({
        name: "bot",
        status: "fail",
        detail: `no bot "${deps.only}" is configured`,
        hint: "see /teleclaude bots for the configured names"
      });
    }
    const telemetryDirs = /* @__PURE__ */ new Set();
    const venvs = /* @__PURE__ */ new Set();
    for (const bot of bots) {
      const dir = deps.telemetryDir(bot);
      if (!telemetryDirs.has(dir)) {
        telemetryDirs.add(dir);
        checks.push({ ...await checkTelemetryDir(dir, deps.uid), bot: bot.name });
      }
      checks.push(...await checkSidecar(bot, deps));
      const venv = bot.transcribe?.kind === "managed" ? bot.transcribe.venv : void 0;
      if (bot.transcribe !== void 0 && (venv === void 0 || !venvs.has(venv))) {
        if (venv !== void 0) {
          venvs.add(venv);
        }
        checks.push(await checkTranscription(bot, deps));
      }
    }
  }
  const status = checks.reduce(
    (worst, check) => RANK[check.status] > RANK[worst] ? check.status : worst,
    "pass"
  );
  return { status, checks };
}
__name(runDoctor, "runDoctor");
function doctorExitCode(status) {
  return RANK[status];
}
__name(doctorExitCode, "doctorExitCode");
async function checkConfig(deps, checks) {
  const file = deps.configFile;
  const info = await stat2(file).catch(() => void 0);
  if (info === void 0) {
    checks.push({
      name: "config",
      status: "fail",
      detail: `${file} does not exist`,
      hint: "create it with a telegram: section (see the README's configuration reference)"
    });
    return void 0;
  }
  if (process.platform !== "win32" && (info.mode & 63) !== 0) {
    checks.push({
      name: "config",
      status: "fail",
      detail: `${file} is readable by other users, and it holds bot tokens`,
      hint: `chmod 600 ${file}`
    });
    return void 0;
  }
  let config;
  try {
    config = await (deps.load ?? loadConfig)(file);
  } catch (error) {
    checks.push({
      name: "config",
      status: "fail",
      detail: redact(error.message),
      hint: "fix the config file; see the README's configuration reference"
    });
    return void 0;
  }
  const bots = [...config.bots.values()];
  if (bots.length === 0) {
    checks.push({
      name: "config",
      status: "fail",
      detail: `${file} configures no bots`,
      hint: "add a bot under telegram: (or telegram-test: for the test server)"
    });
    return config;
  }
  const test = bots.filter((bot) => bot.environment === "test").length;
  checks.push({
    name: "config",
    status: "pass",
    detail: `${file}: ${bots.length} bot(s): ${bots.map((bot) => bot.name).join(", ")}` + (test > 0 ? ` (${test} on the test server)` : "") + (config.defaultBot !== void 0 ? `; default ${config.defaultBot}` : "")
  });
  for (const bot of bots.filter(
    (b) => b.setupMode && (deps.only === void 0 || b.name === deps.only)
  )) {
    checks.push({
      name: "owner",
      status: "warn",
      bot: bot.name,
      detail: `${bot.name} has no owner-id: it only tells people their own id`,
      hint: `message the bot, then put the id it tells you as owner-id under ${bot.configName}`
    });
  }
  return config;
}
__name(checkConfig, "checkConfig");
function checkNode(version) {
  const major = Number.parseInt(version.split(".")[0] ?? "", 10);
  if (Number.isNaN(major) || major < REQUIRED_NODE_MAJOR) {
    return {
      name: "node",
      status: "fail",
      detail: `Node.js ${version}; teleclaude needs ${REQUIRED_NODE_MAJOR} or newer`,
      hint: `install Node.js ${REQUIRED_NODE_MAJOR} (for example with fnm or nvm) and make it the node on PATH`
    };
  }
  return { name: "node", status: "pass", detail: `Node.js ${version}` };
}
__name(checkNode, "checkNode");
async function checkBuild(root, build) {
  const dist = path4.join(root, "dist");
  const missing = [];
  let oldest = Number.POSITIVE_INFINITY;
  for (const bundle of BUNDLES) {
    const info = await stat2(path4.join(dist, bundle)).catch(() => void 0);
    if (info === void 0) {
      missing.push(bundle);
    } else {
      oldest = Math.min(oldest, info.mtimeMs);
    }
  }
  if (missing.length > 0) {
    return {
      name: "build",
      status: "fail",
      detail: `${dist} lacks ${missing.join(", ")}`,
      hint: build.source === void 0 ? "run pnpm build in the checkout" : "reinstall the plugin: claude plugin update teleclaude@teleclaude"
    };
  }
  if (build.source === void 0) {
    const newer = await newestMtime(path4.join(root, "src"));
    if (newer > oldest) {
      return {
        name: "build",
        status: "warn",
        detail: `teleclaude ${buildLabel(build)}: dist/ is older than the sources in src/`,
        hint: "run pnpm build, then /teleclaude restart"
      };
    }
  }
  return { name: "build", status: "pass", detail: `teleclaude ${buildLabel(build)} in ${root}` };
}
__name(checkBuild, "checkBuild");
async function newestMtime(dir) {
  let newest = 0;
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".ts")) {
      const info = await stat2(path4.join(entry.parentPath, entry.name)).catch(() => void 0);
      newest = Math.max(newest, info?.mtimeMs ?? 0);
    }
  }
  return newest;
}
__name(newestMtime, "newestMtime");
async function checkPrivateDir(name, dir, uid) {
  const info = await lstat(dir).catch(() => void 0);
  if (info === void 0) {
    return { name, status: "pass", detail: `${dir} does not exist yet (created on first use)` };
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    return {
      name,
      status: "fail",
      detail: `${dir} is not a directory`,
      hint: `move ${dir} out of the way`
    };
  }
  if (uid !== void 0 && info.uid !== uid) {
    return {
      name,
      status: "fail",
      detail: `${dir} belongs to another user`,
      hint: `teleclaude refuses to use it; remove it or set its owner to you`
    };
  }
  if ((info.mode & 63) !== 0) {
    return {
      name,
      status: "warn",
      detail: `${dir} is open to other users (mode ${(info.mode & 511).toString(8)})`,
      hint: `chmod 700 ${dir}`
    };
  }
  return { name, status: "pass", detail: dir };
}
__name(checkPrivateDir, "checkPrivateDir");
async function checkTelemetryDir(dir, uid) {
  const base = await checkPrivateDir("telemetry folder", dir, uid);
  if (base.status === "fail" || base.detail.endsWith("(created on first use)")) {
    return base;
  }
  try {
    await access(dir, constants.W_OK);
  } catch {
    return {
      name: "telemetry folder",
      status: "fail",
      detail: `${dir} is not writable: the sidecar can't write its logs`,
      hint: `chmod u+w ${dir}, or set telemetry: dir: to another folder`
    };
  }
  return base.status === "pass" ? { ...base, detail: `${dir} (writable)` } : base;
}
__name(checkTelemetryDir, "checkTelemetryDir");
async function checkStartupLog(file, now) {
  const name = "plugin start";
  const text2 = await readFile2(file, "utf8").catch(() => void 0);
  if (text2 === void 0) {
    return {
      name,
      status: "warn",
      detail: `no plugin start recorded (${file})`,
      hint: "start Claude Code with the plugin installed; if it is, the plugin's code never ran: see docs/troubleshooting.md"
    };
  }
  const starts = text2.split("\n").filter((line) => line.trim() !== "").map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return void 0;
    }
  }).filter((entry) => entry !== void 0 && entry.refreshed === void 0 && entry.at);
  const last = starts.at(-1);
  if (last === void 0) {
    return {
      name,
      status: "warn",
      detail: `${file} records no session start`,
      hint: "start Claude Code with the plugin installed"
    };
  }
  const at = Date.parse(last.at ?? "");
  const age = Number.isNaN(at) ? void 0 : now - at;
  const when = age === void 0 ? "at an unknown time" : `${shortAge(age)} ago`;
  const version = last.version !== void 0 ? ` (${last.version})` : "";
  if (last.problems !== void 0 && last.problems.length > 0) {
    return {
      name,
      status: "fail",
      detail: `the last session start${version}, ${when}, failed: ${last.problems.join("; ")}`,
      hint: "see docs/troubleshooting.md; restart the session after fixing it"
    };
  }
  if (age !== void 0 && age > STALE_START_MS) {
    return {
      name,
      status: "warn",
      detail: `the last session start${version} was ${when}`,
      hint: "no session has loaded the plugin recently; is it still enabled?"
    };
  }
  return { name, status: "pass", detail: `the last session start${version} was ${when}` };
}
__name(checkStartupLog, "checkStartupLog");
function checkScope(bot, status, deps) {
  const name = "sidecar scope";
  if (status.scope !== void 0) {
    return { name, status: "pass", bot: bot.name, detail: `runs in ${status.scope}` };
  }
  if (!bot.sidecarScope) {
    return { name, status: "pass", bot: bot.name, detail: "n/a: sidecar.scope is off" };
  }
  if (!(deps.canUseScope ?? canUseScope)()) {
    return { name, status: "pass", bot: bot.name, detail: "n/a: no systemd user session here" };
  }
  return {
    name,
    status: "warn",
    bot: bot.name,
    detail: `started directly, not in ${sidecarScopeUnit(bot.name)}: it dies with the service or terminal that started it`,
    hint: `/teleclaude restart ${bot.name}, then /teleclaude logs ${bot.name} if it falls back again`
  };
}
__name(checkScope, "checkScope");
async function checkSidecar(bot, deps) {
  let answers;
  try {
    answers = await deps.ask(bot);
  } catch (error) {
    return [
      {
        name: "sidecar",
        status: "fail",
        bot: bot.name,
        detail: `the sidecar did not answer: ${redact(error.message)}`,
        hint: `/teleclaude restart ${bot.name}`
      }
    ];
  }
  if (answers === void 0) {
    return [
      {
        name: "sidecar",
        status: "pass",
        bot: bot.name,
        detail: "not running (it starts when a session connects; Telegram not checked)"
      }
    ];
  }
  const checks = [];
  const status = answers.status;
  const health = answers.health;
  if (health !== void 0) {
    const problems = health.checks.filter((check) => check.status !== "ok");
    const verdict = health.status === "ok" ? "pass" : health.status === "degraded" ? "warn" : "fail";
    const polling = status?.polling === false ? "not polling" : "polling";
    const heard = status?.lastUpdateAt !== void 0 ? `; last update ${shortAge(deps.now() - status.lastUpdateAt)} ago` : "";
    checks.push({
      name: "sidecar",
      status: verdict,
      bot: bot.name,
      detail: problems.length === 0 ? `running, ${polling}${heard}` : `${health.status}: ${problems.map((check) => `${check.name}: ${redact(check.detail)}`).join("; ")}`,
      ...verdict !== "pass" && {
        hint: status?.polling === false ? `/teleclaude resume ${bot.name} to poll again, or /teleclaude logs ${bot.name}` : `/teleclaude logs ${bot.name}`
      }
    });
  }
  if (status?.version !== void 0) {
    const running = buildLabel({
      version: status.version,
      ...status.source !== void 0 && { source: status.source }
    });
    const installed = buildLabel(deps.build);
    checks.push(
      running === installed ? { name: "sidecar build", status: "pass", bot: bot.name, detail: `runs ${running}` } : {
        name: "sidecar build",
        status: "warn",
        bot: bot.name,
        detail: `runs ${running}, not the installed ${installed}`,
        hint: shouldUpgrade(deps.build, status) ? `fixes itself the next time a session on ${installed} connects to it; or /teleclaude restart ${bot.name} now` : `/teleclaude restart ${bot.name}`
      }
    );
  }
  if (status !== void 0) {
    checks.push(checkScope(bot, status, deps));
  }
  if (answers.bot !== void 0) {
    checks.push({
      name: "telegram",
      status: "pass",
      bot: bot.name,
      detail: `getMe: @${answers.bot.username} (id ${answers.bot.id})`
    });
  } else if (answers.botError !== void 0) {
    checks.push({
      name: "telegram",
      status: "fail",
      bot: bot.name,
      detail: `getMe failed: ${redact(answers.botError)}`,
      hint: /401|unauthorized/i.test(answers.botError) ? `Telegram refused the token: check api-key for ${bot.configName} (BotFather /token)` : `/teleclaude logs ${bot.name}`
    });
  }
  return checks;
}
__name(checkSidecar, "checkSidecar");
async function checkTranscription(bot, deps) {
  const name = "transcription";
  let env;
  try {
    env = await deps.transcription(bot);
  } catch (error) {
    return {
      name,
      status: "fail",
      bot: bot.name,
      detail: redact(error.message),
      hint: `/teleclaude transcription status ${bot.name}`
    };
  }
  switch (env.kind) {
    case "not-configured":
      return { name, status: "pass", bot: bot.name, detail: "not configured" };
    case "command":
      return { name, status: "pass", bot: bot.name, detail: "uses its own transcribe command" };
    default:
      if (env.installing) {
        return { name, status: "pass", bot: bot.name, detail: `installing in ${env.venv}` };
      }
      if (env.state === "managed" && env.marker?.status === "failed") {
        return {
          name,
          status: "fail",
          bot: bot.name,
          detail: `the install in ${env.venv} failed${env.marker.error !== void 0 ? `: ${redact(env.marker.error).slice(0, 300)}` : ""}`,
          hint: `/teleclaude transcription install ${bot.name} to try again`
        };
      }
      if (env.state === "managed" && env.marker?.status === "installing") {
        return {
          name,
          status: "warn",
          bot: bot.name,
          detail: `an install in ${env.venv} did not finish`,
          hint: `/teleclaude transcription install ${bot.name}`
        };
      }
      if (env.state === "managed") {
        return { name, status: "pass", bot: bot.name, detail: `ready in ${env.venv}` };
      }
      return {
        name,
        status: "warn",
        bot: bot.name,
        detail: `configured, but ${env.venv} is ${env.state === "missing" ? "not installed" : env.state}`,
        hint: `/teleclaude transcription install ${bot.name}`
      };
  }
}
__name(checkTranscription, "checkTranscription");
function redact(text2) {
  return text2.replace(/bot\d+:[A-Za-z0-9_-]{20,}/g, "bot<redacted>").replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g, "<redacted>");
}
__name(redact, "redact");
function shortAge(ms) {
  const seconds = Math.max(0, Math.round(ms / 1e3));
  if (seconds < 90) {
    return `${seconds}s`;
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) {
    return `${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}
__name(shortAge, "shortAge");

// src/shared/history.ts
var UNITS = {
  s: 1e3,
  m: 60 * 1e3,
  min: 60 * 1e3,
  h: 60 * 60 * 1e3,
  d: 24 * 60 * 60 * 1e3,
  w: 7 * 24 * 60 * 60 * 1e3
};
function parseTimePoint(value, now, where) {
  const span = /^\s*(\d+)\s*(s|m|min|h|d|w)\s*$/i.exec(value);
  if (span !== null) {
    const unit = UNITS[(span[2] ?? "").toLowerCase()];
    return now - Number(span[1]) * unit;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(value.trim())) {
    const at = Date.parse(value);
    if (!Number.isNaN(at)) {
      return at;
    }
  }
  throw new Error(`${where} must be a span such as 30m, 2h or 1d, or an ISO time`);
}
__name(parseTimePoint, "parseTimePoint");
function positive(value, name) {
  if (value === void 0 || value === "") {
    return void 0;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}
__name(positive, "positive");
function idList(value) {
  if (value === void 0 || value === "" || Array.isArray(value) && value.length === 0) {
    return void 0;
  }
  const items = typeof value === "string" ? value.split(",").map((part) => part.trim()) : value;
  const ids = items.map((item) => positive(item, "ids"));
  if (ids.length > MAX_HISTORY_MESSAGES) {
    throw new Error(`ids may list at most ${MAX_HISTORY_MESSAGES} messages`);
  }
  return ids;
}
__name(idList, "idList");
function historyRange(options2, now = Date.now()) {
  const ids = idList(options2.ids);
  const last = positive(options2.last, "last");
  const sinceId = positive(options2.sinceId, "since_id");
  const fromId = positive(options2.fromId, "from_id");
  const toId = positive(options2.toId, "to_id");
  const since = options2.since ? options2.since : void 0;
  const until = options2.until ? options2.until : void 0;
  const after = options2.afterInstruction === true;
  const kinds = [
    after,
    ids !== void 0,
    last !== void 0,
    sinceId !== void 0,
    fromId !== void 0 || toId !== void 0,
    since !== void 0 || until !== void 0
  ].filter(Boolean).length;
  if (kinds > 1) {
    throw new Error(
      "give one range: after_instruction, ids, last, since_id, from_id/to_id, or since/until"
    );
  }
  if (after) {
    return { kind: "after-instruction" };
  }
  if (ids !== void 0) {
    return { kind: "list", ids };
  }
  if (last !== void 0) {
    return { kind: "last", count: last };
  }
  if (sinceId !== void 0) {
    return { kind: "ids", from: sinceId };
  }
  if (fromId !== void 0 || toId !== void 0) {
    return {
      kind: "ids",
      ...fromId !== void 0 && { from: fromId },
      ...toId !== void 0 && { to: toId }
    };
  }
  if (until !== void 0 && since === void 0) {
    throw new Error("until needs since");
  }
  if (since !== void 0) {
    const from = parseTimePoint(since, now, "since");
    const to = until === void 0 ? void 0 : parseTimePoint(until, now, "until");
    return { kind: "time", from, ...to !== void 0 && { to } };
  }
  return { kind: "since-instruction" };
}
__name(historyRange, "historyRange");

// src/shared/paths.ts
import { createHash } from "node:crypto";
import { chmod, lstat as lstat2, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path5 from "node:path";
var MAX_SOCKET_PATH = 100;
function runtimeDir(env = process.env) {
  if (env.XDG_RUNTIME_DIR) {
    return path5.join(env.XDG_RUNTIME_DIR, "teleclaude");
  }
  const uid = process.getuid?.() ?? "user";
  return path5.join(tmpdir(), `teleclaude-${uid}`);
}
__name(runtimeDir, "runtimeDir");
function botPaths(bot, dir = runtimeDir()) {
  let socket = path5.join(dir, `${bot}.sock`);
  if (Buffer.byteLength(socket) > MAX_SOCKET_PATH) {
    const digest = createHash("sha256").update(bot).digest("hex").slice(0, 16);
    socket = path5.join(dir, `${digest}.sock`);
  }
  return {
    socket,
    lock: path5.join(dir, `${bot}.lock`),
    log: path5.join(dir, `${bot}.log`)
  };
}
__name(botPaths, "botPaths");
async function ensureRuntimeDir(dir = runtimeDir()) {
  await mkdir(dir, { recursive: true, mode: 448 });
  const info = await lstat2(dir);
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
__name(ensureRuntimeDir, "ensureRuntimeDir");

// src/shared/project.ts
var import_yaml2 = __toESM(require_dist(), 1);
var MAX_PROJECT_FILE_BYTES = 64 * 1024;
var FRONTMATTER = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;
function parseProjectFile(text2, where, baseDir) {
  if (Buffer.byteLength(text2) > MAX_PROJECT_FILE_BYTES) {
    throw new ConfigError(`${where} is larger than 64 KiB`);
  }
  let body = text2.replace(/^﻿/, "");
  let commands = /* @__PURE__ */ new Map();
  const match = FRONTMATTER.exec(body);
  if (match !== null) {
    let front;
    try {
      front = (0, import_yaml2.parse)(match[1] ?? "");
    } catch (error) {
      throw new ConfigError(
        `${where}: the frontmatter is not valid YAML: ${error.message}`
      );
    }
    if (front !== null && front !== void 0) {
      if (typeof front !== "object" || Array.isArray(front)) {
        throw new ConfigError(`${where}: the frontmatter must be a map`);
      }
      const unknown = Object.keys(front).filter((key) => key !== "commands");
      if (unknown.length > 0) {
        throw new ConfigError(`${where}: unknown frontmatter key(s): ${unknown.join(", ")}`);
      }
      commands = parseCommandEntries(
        front.commands,
        `${where} commands`,
        { baseDir }
      );
    }
    body = body.slice(match[0].length);
  }
  const instructions = body.replace(/<!--[\s\S]*?-->/g, "").trim();
  return {
    commands: Object.fromEntries(commands),
    ...instructions !== "" && { instructions }
  };
}
__name(parseProjectFile, "parseProjectFile");

// src/shared/restart.ts
import { readFile as readFile3 } from "node:fs/promises";
var RestartError = class extends Error {
  static {
    __name(this, "RestartError");
  }
  name = "RestartError";
};
async function restartSidecar(target, deps) {
  const timeoutMs = deps.timeoutMs ?? 1e4;
  const connect2 = deps.connect ?? ((socket) => SidecarConnection.connect(socket));
  const alive = deps.ownProcessAlive ?? ownProcessAlive;
  const kill = deps.kill ?? ((pid2, signal) => process.kill(pid2, signal));
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const pid = await lockPid(target.lock);
  const exited = /* @__PURE__ */ __name(async () => {
    const holder = await lockPid(target.lock);
    return holder === void 0 || holder !== pid || !alive(holder);
  }, "exited");
  const waitForExit = /* @__PURE__ */ __name(async () => {
    for (let waited = 0; waited < timeoutMs; waited += 100) {
      if (await exited()) {
        return true;
      }
      await sleep(100);
    }
    return exited();
  }, "waitForExit");
  let reason;
  try {
    const connection = await connect2(target.socket);
    try {
      await connection.request({
        type: "shutdown",
        sessionId: deps.sessionId,
        ...deps.reason !== void 0 && { reason: deps.reason }
      });
    } finally {
      connection.close();
    }
    if (await waitForExit()) {
      return { stopped: "requested", ...pid !== void 0 && { pid } };
    }
    reason = `it did not exit within ${Math.round(timeoutMs / 1e3)} s`;
  } catch (error) {
    reason = `it did not answer (${error.message})`;
  }
  if (pid === void 0 || !alive(pid)) {
    if (pid === void 0) {
      return { stopped: "not-running" };
    }
    return { stopped: "requested", pid };
  }
  kill(pid, "SIGTERM");
  if (!await waitForExit()) {
    throw new RestartError(
      `the sidecar (pid ${pid}) did not exit after SIGTERM; stop it by hand (${reason})`
    );
  }
  return { stopped: "signalled", pid, reason };
}
__name(restartSidecar, "restartSidecar");
async function lockPid(file) {
  const text2 = await readFile3(file, "utf8").catch(() => "");
  const pid = Number.parseInt(text2.trim(), 10);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : void 0;
}
__name(lockPid, "lockPid");
function ownProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
__name(ownProcessAlive, "ownProcessAlive");

// src/shared/sidecar.ts
async function resolveTarget(projectDir, botName) {
  const config = await loadConfig();
  const bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  await ensureRuntimeDir();
  return { bot, paths: botPaths(bot.fileKey) };
}
__name(resolveTarget, "resolveTarget");
async function listBots(projectDir) {
  const config = await loadConfig();
  let defaultBot = null;
  try {
    defaultBot = resolveBot(config, { projectDir }).name;
  } catch (error) {
    if (!(error instanceof ConfigError)) {
      throw error;
    }
  }
  const all = [...config.bots.values()];
  return {
    bots: all.map((bot) => bot.name),
    default: defaultBot,
    test: all.filter((bot) => bot.environment === "test").map((bot) => bot.name),
    setup: all.filter((bot) => bot.setupMode).map((bot) => bot.name)
  };
}
__name(listBots, "listBots");
var MAX_INSTRUCTIONS_BYTES = 64 * 1024;
async function widgetSettings(projectDir, botName) {
  const config = await loadConfig();
  const bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  return { bot: bot.name, widgets: bot.widgets ?? DEFAULT_WIDGETS_CONFIG };
}
__name(widgetSettings, "widgetSettings");
async function delegateSettings(projectDir, botName, projectFile) {
  const config = await loadConfig();
  const bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  const delegation = bot.delegate;
  const sources = [];
  let project;
  if (projectFile !== void 0) {
    const { instructions } = parseProjectFile(projectFile.text, projectFile.where, projectDir);
    if (instructions !== void 0 && instructions.trim() !== "") {
      project = instructions.trim();
    }
  }
  const helper = /* @__PURE__ */ __name((name) => {
    const own = delegation?.[name];
    const configured = own?.instructions !== void 0 ? cleanInstructions(own.instructions) : "";
    if (configured !== "") {
      sources.push(`the bot's config (delegation.${name})`);
    }
    const instructions = [configured, project ?? ""].filter(Boolean).join("\n\n");
    if (Buffer.byteLength(instructions) > MAX_INSTRUCTIONS_BYTES) {
      throw new ConfigError(`the ${name} instructions are larger than 64 KiB`);
    }
    return {
      model: own?.model ?? DEFAULT_DELEGATE_MODEL,
      ...instructions !== "" && { instructions }
    };
  }, "helper");
  const triage = helper("triage");
  const delegate = helper("delegate");
  if (project !== void 0 && projectFile !== void 0) {
    sources.push(projectFile.where);
  }
  return {
    bot: bot.name,
    mode: delegation?.mode ?? "delegate",
    configured: delegation !== void 0,
    triage,
    delegate,
    instructionSources: sources
  };
}
__name(delegateSettings, "delegateSettings");
function cleanInstructions(text2) {
  return text2.replace(/<!--[\s\S]*?-->/g, "").trim();
}
__name(cleanInstructions, "cleanInstructions");
function namedBot(config, name) {
  const bot = config.bots.get(name);
  if (bot === void 0) {
    throw new ConfigError(
      `no bot "${name}" is configured; configured: ${[...config.bots.keys()].join(", ")}`
    );
  }
  return bot;
}
__name(namedBot, "namedBot");

// src/shared/telemetry/files.ts
import { homedir as homedir2 } from "node:os";
import path6 from "node:path";

// src/shared/telemetry/otlp.ts
var SEVERITY = { debug: 5, info: 9, warn: 13, error: 17 };
var BY_SEVERITY = new Map(
  Object.entries(SEVERITY).map(([level, n]) => [n, level])
);

// src/shared/telemetry/files.ts
function defaultTelemetryDir(env = process.env, platform = process.platform, home = homedir2()) {
  if (platform === "darwin") {
    return path6.join(home, "Library", "Logs", "teleclaude", "otel");
  }
  const base = env.XDG_STATE_HOME || path6.join(home, ".local", "state");
  return path6.join(base, "teleclaude", "otel");
}
__name(defaultTelemetryDir, "defaultTelemetryDir");

// src/shared/telemetry/metrics.ts
function promName(name) {
  return name.replace(/[^a-zA-Z0-9_:]/g, "_");
}
__name(promName, "promName");
function promLabels(attributes, extra) {
  const pairs = Object.entries(attributes).map(
    ([key, value]) => `${promName(key)}="${String(value).replace(/["\\\n]/g, "\\$&")}"`
  );
  if (extra !== void 0) {
    pairs.push(`${extra[0]}="${extra[1]}"`);
  }
  return pairs.length === 0 ? "" : `{${pairs.join(",")}}`;
}
__name(promLabels, "promLabels");
function renderPrometheus(metrics) {
  const lines = [];
  for (const metric of metrics) {
    const name = promName(metric.name);
    const type = metric.kind === "histogram" ? "histogram" : metric.kind === "counter" ? "counter" : "gauge";
    const full = metric.kind === "counter" ? `${name}_total` : name;
    lines.push(`# HELP ${full} ${metric.description}`, `# TYPE ${full} ${type}`);
    for (const point of metric.points) {
      if (point.histogram !== void 0) {
        let cumulative = 0;
        point.histogram.bucketCounts.forEach((count, index) => {
          cumulative += count;
          const le = index < (metric.bounds?.length ?? 0) ? String(metric.bounds?.[index]) : "+Inf";
          lines.push(`${name}_bucket${promLabels(point.attributes, ["le", le])} ${cumulative}`);
        });
        lines.push(`${name}_sum${promLabels(point.attributes)} ${point.histogram.sum}`);
        lines.push(`${name}_count${promLabels(point.attributes)} ${point.histogram.count}`);
      } else {
        lines.push(`${full}${promLabels(point.attributes)} ${point.value ?? 0}`);
      }
    }
  }
  return `${lines.join("\n")}
`;
}
__name(renderPrometheus, "renderPrometheus");

// src/shared/transcription-env.ts
import { execFile } from "node:child_process";
import { existsSync as existsSync3 } from "node:fs";
import { mkdir as mkdir2, readdir as readdir2, readFile as readFile5, rm, stat as stat4, writeFile } from "node:fs/promises";
import path7 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// src/sidecar/lock.ts
import { open, readFile as readFile4, stat as stat3, unlink } from "node:fs/promises";
var DEFAULT_GRACE_MS = 1e4;
var BREAK_STALE_MS = 1e4;
var MAX_ATTEMPTS = 20;
var Lock = class {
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
async function acquireLock(lockPath, options2 = {}) {
  const pid = options2.pid ?? process.pid;
  const isAlive = options2.isAlive ?? processExists;
  const isServing = options2.isServing ?? (async () => false);
  const graceMs = options2.graceMs ?? DEFAULT_GRACE_MS;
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
__name(acquireLock, "acquireLock");
function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
__name(processExists, "processExists");
async function tryCreate(lockPath, pid) {
  let handle;
  try {
    handle = await open(lockPath, "wx", 384);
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
__name(tryCreate, "tryCreate");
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
__name(breakStaleLock, "breakStaleLock");
async function readPid(file) {
  const text2 = await readFile4(file, "utf8").catch(() => "");
  const pid = Number.parseInt(text2.trim(), 10);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : void 0;
}
__name(readPid, "readPid");
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
__name(delay, "delay");

// src/shared/transcription-env.ts
var MARKER = ".teleclaude-whisper";
var PACKAGES = ["faster-whisper==1.2.1", "av<16"];
var GPU_PACKAGES = ["nvidia-cublas-cu12", "nvidia-cudnn-cu12==9.*"];
var runProgram = /* @__PURE__ */ __name((program, args) => new Promise((resolve) => {
  execFile(
    program,
    [...args],
    { maxBuffer: 16 * 1024 * 1024, timeout: 60 * 60 * 1e3 },
    (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : error.code ? 127 : 1;
      resolve({
        code,
        stdout: String(stdout),
        stderr: String(stderr) || (error !== null && code === 127 ? error.message : "")
      });
    }
  );
}), "runProgram");
var TranscriptionEnvError = class extends Error {
  static {
    __name(this, "TranscriptionEnvError");
  }
  name = "TranscriptionEnvError";
};
async function envState(dir) {
  let entries;
  try {
    entries = await readdir2(dir);
  } catch (error) {
    const code = error.code;
    if (code === "ENOENT") {
      return { state: "missing" };
    }
    if (code === "ENOTDIR") {
      return { state: "foreign" };
    }
    throw error;
  }
  if (entries.length === 0) {
    return { state: "empty" };
  }
  if (!entries.includes(MARKER)) {
    return { state: "foreign" };
  }
  try {
    const marker = JSON.parse(await readFile5(path7.join(dir, MARKER), "utf8"));
    return { state: "managed", marker };
  } catch {
    return {
      state: "managed",
      marker: {
        status: "failed",
        model: "",
        gpuLibraries: false,
        installedAt: "",
        error: "marker unreadable"
      }
    };
  }
}
__name(envState, "envState");
async function installEnv(config, deps = {}) {
  const run = deps.run ?? runProgram;
  const progress = deps.progress ?? (() => {
  });
  const python = deps.python ?? "python3";
  const script = deps.script ?? transcriberScript();
  const dir = config.venv;
  const before = await envState(dir);
  if (before.state === "foreign") {
    throw new TranscriptionEnvError(
      `${dir} is not empty and was not created by teleclaude; point transcribe.venv at an empty or missing folder`
    );
  }
  await mkdir2(path7.dirname(dir), { recursive: true });
  const lock = await acquireLock(`${dir}.lock`, { isServing: /* @__PURE__ */ __name(async () => true, "isServing") });
  if (lock === void 0) {
    throw new TranscriptionEnvError(`another process is installing into ${dir}`);
  }
  const gpu = config.gpuLibraries === "auto" ? config.device !== "cpu" && await (deps.hasNvidiaGpu ?? hasNvidiaGpu)() : config.gpuLibraries;
  const marker = {
    status: "installing",
    model: config.model,
    gpuLibraries: gpu,
    installedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  const step = /* @__PURE__ */ __name(async (label, program, args) => {
    progress(label);
    const result = await run(program, args);
    if (result.code !== 0) {
      throw new TranscriptionEnvError(
        `${label} failed: ${lastLines(result.stderr || result.stdout)}`
      );
    }
    return result;
  }, "step");
  try {
    if (before.state !== "managed") {
      const check = await run(python, ["-c", "import venv, ensurepip"]);
      if (check.code !== 0) {
        throw new TranscriptionEnvError(
          `${python} cannot create virtual environments; install python3-venv (Debian/Ubuntu: sudo apt install python3-venv)`
        );
      }
      await step(`creating the environment in ${dir}`, python, ["-m", "venv", dir]);
      await writeMarker(dir, marker);
    }
    const bin = path7.join(dir, "bin");
    await step("installing faster-whisper", path7.join(bin, "pip"), [
      "install",
      "--disable-pip-version-check",
      ...PACKAGES
    ]);
    if (gpu) {
      await step("installing the CUDA libraries (about 2.5 GB)", path7.join(bin, "pip"), [
        "install",
        "--disable-pip-version-check",
        ...GPU_PACKAGES
      ]);
    }
    await step(`downloading the ${config.model} model`, path7.join(bin, "python"), [
      script,
      "--download-only",
      "--model",
      config.model,
      "--model-dir",
      path7.join(dir, "models")
    ]);
    const version = await run(path7.join(bin, "python"), [
      "-c",
      "import faster_whisper; print(faster_whisper.__version__)"
    ]);
    const ready = {
      ...marker,
      status: "ready",
      ...version.code === 0 && { fasterWhisper: version.stdout.trim() }
    };
    await writeMarker(dir, ready);
    progress("transcription is ready");
    return ready;
  } catch (error) {
    if ((await envState(dir)).state === "managed") {
      await writeMarker(dir, { ...marker, status: "failed", error: error.message });
    }
    throw error;
  } finally {
    await lock.release();
  }
}
__name(installEnv, "installEnv");
async function uninstallEnv(dir) {
  const state = await envState(dir);
  if (state.state === "missing") {
    return false;
  }
  if (state.state !== "managed") {
    throw new TranscriptionEnvError(
      `${dir} was not created by teleclaude (no ${MARKER} marker); remove it yourself if you want it gone`
    );
  }
  const lock = await acquireLock(`${dir}.lock`, { isServing: /* @__PURE__ */ __name(async () => true, "isServing") });
  if (lock === void 0) {
    throw new TranscriptionEnvError(`an install into ${dir} is running; try again when it ends`);
  }
  try {
    await rm(dir, { recursive: true, force: true });
  } finally {
    await lock.release();
  }
  return true;
}
__name(uninstallEnv, "uninstallEnv");
async function envStatus(config) {
  if (config === void 0) {
    return { kind: "not-configured" };
  }
  if (config.kind === "command") {
    return { kind: "command", command: config.command };
  }
  const state = await envState(config.venv);
  const lock = await stat4(`${config.venv}.lock`).catch(() => void 0);
  return {
    kind: "managed",
    venv: config.venv,
    state: state.state,
    ...state.state === "managed" && { marker: state.marker },
    ...state.state === "managed" && {
      modelsBytes: await folderSize(path7.join(config.venv, "models"))
    },
    installing: lock !== void 0
  };
}
__name(envStatus, "envStatus");
function transcriberScript(from = import.meta.url) {
  const here = path7.dirname(fileURLToPath2(from));
  const candidates = [
    path7.resolve(here, "..", "scripts", "transcribe.py"),
    path7.resolve(here, "..", "..", "scripts", "transcribe.py")
  ];
  return candidates.find((file) => existsSync3(file)) ?? candidates[0];
}
__name(transcriberScript, "transcriberScript");
async function hasNvidiaGpu(run = runProgram) {
  const result = await run("nvidia-smi", ["-L"]);
  return result.code === 0 && /GPU/.test(result.stdout);
}
__name(hasNvidiaGpu, "hasNvidiaGpu");
async function writeMarker(dir, marker) {
  await writeFile(path7.join(dir, MARKER), `${JSON.stringify(marker, null, 2)}
`, { mode: 384 });
}
__name(writeMarker, "writeMarker");
async function folderSize(dir) {
  let total = 0;
  const entries = await readdir2(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isFile()) {
      const info = await stat4(path7.join(entry.parentPath, entry.name)).catch(() => void 0);
      total += info?.size ?? 0;
    }
  }
  return total;
}
__name(folderSize, "folderSize");
function lastLines(text2) {
  return text2.trim().split("\n").slice(-3).join(" / ").slice(0, 500);
}
__name(lastLines, "lastLines");

// src/shared/usage.ts
function shortCount(n) {
  if (n < 1e3) {
    return String(n);
  }
  if (n < 999500) {
    return `${trim(n / 1e3)}k`;
  }
  if (n < 9995e5) {
    return `${trim(n / 1e6)}M`;
  }
  return `${trim(n / 1e9)}B`;
}
__name(shortCount, "shortCount");
function trim(value) {
  return value >= 100 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, "");
}
__name(trim, "trim");
function usageLine(totals) {
  const input = totals.input + totals.cacheRead + totals.cacheWrite;
  const cached = input === 0 ? 0 : Math.round(totals.cacheRead / input * 100);
  const messages = `${totals.messages} message${totals.messages === 1 ? "" : "s"}`;
  return `${shortCount(totals.output)} out \xB7 ${shortCount(input)} in (${cached}% cached) \xB7 ${messages}`;
}
__name(usageLine, "usageLine");
var RANGE_TEXT = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days" };
function formatUsage(report) {
  const span = report.from === report.to ? report.from : `${report.from} to ${report.to}`;
  const head = `${RANGE_TEXT[report.range]} (UTC, ${span}), by ${report.by}`;
  if (report.rows.length === 0) {
    return `${head}: nothing metered.`;
  }
  const rows = report.rows.map((row) => `\u2022 ${row.key}: ${usageLine(row)}`);
  return [head, ...rows, `Total: ${usageLine(report.total)}`].join("\n");
}
__name(formatUsage, "formatUsage");

// src/sidecar/health.ts
var LONG_POLL_SECONDS = 30;
var HEARTBEAT_STALE_MS = (2 * LONG_POLL_SECONDS + 15) * 1e3;
var ERROR_WINDOW_MS = 5 * 60 * 1e3;
var RANK2 = { ok: 0, degraded: 1, down: 2 };
function healthExitCode(status) {
  return RANK2[status];
}
__name(healthExitCode, "healthExitCode");

// src/sidecar/session-store.ts
import { DatabaseSync } from "node:sqlite";
function toRecord(row) {
  return {
    sessionId: row.session_id,
    label: row.label,
    attachedAt: row.attached_at,
    ...row.ended !== null && { ended: row.ended },
    ...row.ended_at !== null && { endedAt: row.ended_at }
  };
}
__name(toRecord, "toRecord");
var LATEST = `SELECT session_id, label, attached_at, ended, ended_at FROM sessions
                ORDER BY attached_at DESC, rowid DESC LIMIT 1`;
function isResumable(latest, sessionId) {
  return latest !== void 0 && latest.sessionId === sessionId && latest.ended === "dropped";
}
__name(isResumable, "isResumable");
function readResumable(file, sessionId) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
  } catch {
    return void 0;
  }
  try {
    db.exec("PRAGMA busy_timeout = 2000");
    const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sessions'").get();
    if (table === void 0) {
      return void 0;
    }
    const row = db.prepare(LATEST).get();
    const latest = row === void 0 ? void 0 : toRecord(row);
    return isResumable(latest, sessionId) ? latest : void 0;
  } finally {
    db.close();
  }
}
__name(readResumable, "readResumable");

// src/sidecar/store.ts
import { homedir as homedir3 } from "node:os";
import path8 from "node:path";
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";

// src/sidecar/media.ts
var MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
var MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

// src/sidecar/usage-store.ts
var DAY_MS2 = 24 * 60 * 60 * 1e3;

// src/sidecar/store.ts
function dataDir(env = process.env) {
  const base = env.XDG_DATA_HOME || path8.join(homedir3(), ".local", "share");
  return path8.join(base, "teleclaude");
}
__name(dataDir, "dataDir");
function storePath(bot, dir = dataDir()) {
  return path8.join(dir, `${bot}.sqlite`);
}
__name(storePath, "storePath");
var KEEP_FOREVER = Number.MAX_SAFE_INTEGER;

// src/ctl/args.ts
var TRUE_VALUES = /* @__PURE__ */ new Set(["true", "yes", "1"]);
var FALSE_VALUES = /* @__PURE__ */ new Set(["false", "no", "0"]);
function normaliseFlags(argv, flags) {
  const out = [];
  for (const [index, arg] of argv.entries()) {
    if (arg === "--") {
      out.push(...argv.slice(index));
      break;
    }
    const match = /^--([^=]+)=(.*)$/s.exec(arg);
    const name = match?.[1];
    const value = match?.[2];
    if (name === void 0 || value === void 0 || !flags.has(name)) {
      out.push(arg);
      continue;
    }
    const lower = value.toLowerCase();
    if (TRUE_VALUES.has(lower)) {
      out.push(`--${name}`);
    } else if (!FALSE_VALUES.has(lower)) {
      throw new Error(`--${name} takes true, false, yes, no, 1 or 0, not "${value}"`);
    }
  }
  return out;
}
__name(normaliseFlags, "normaliseFlags");

// src/ctl/main.ts
var options = {
  session: { type: "string" },
  project: { type: "string" },
  bot: { type: "string" },
  mode: { type: "string" },
  model: { type: "string" },
  chat: { type: "string" },
  thread: { type: "string" },
  "project-file": { type: "string" },
  "if-unattached": { type: "boolean" },
  resume: { type: "boolean" },
  last: { type: "string" },
  "since-id": { type: "string" },
  ids: { type: "string" },
  "after-instruction": { type: "boolean" },
  unread: { type: "boolean" },
  kept: { type: "boolean" },
  pinned: { type: "boolean" },
  tag: { type: "string" },
  set: { type: "boolean" },
  for: { type: "string" },
  action: { type: "string" },
  before: { type: "string" },
  "from-id": { type: "string" },
  "to-id": { type: "string" },
  since: { type: "string" },
  until: { type: "string" },
  poll: { type: "string" },
  open: { type: "boolean" },
  kind: { type: "string" },
  limit: { type: "string" },
  message: { type: "string" },
  retry: { type: "boolean" },
  dir: { type: "string" },
  emoji: { type: "string" },
  "custom-emoji": { type: "string" },
  "to-user": { type: "string" },
  "reply-to-ephemeral": { type: "string" },
  "notify-reactions": { type: "boolean" },
  silent: { type: "boolean" },
  buttons: { type: "string" },
  once: { type: "boolean" },
  format: { type: "string" },
  "link-preview": { type: "string" },
  pin: { type: "boolean" },
  ephemeral: { type: "string" },
  via: { type: "string" },
  target: { type: "string" },
  // access: whose access; send: whose button presses count.
  who: { type: "string" },
  scope: { type: "string" },
  "from-chat": { type: "string" },
  copy: { type: "boolean" },
  protect: { type: "boolean" },
  "draft-id": { type: "string" },
  meter: { type: "string" },
  range: { type: "string" },
  welcome: { type: "string" },
  request: { type: "string" },
  decision: { type: "string" },
  by: { type: "string" },
  photo: { type: "string" },
  seconds: { type: "string" },
  stop: { type: "boolean" }
};
function parseCommandLine() {
  const flags = new Set(
    Object.entries(options).filter(([, option]) => option.type === "boolean").map(([name]) => name)
  );
  try {
    return parseArgs({
      args: normaliseFlags(process.argv.slice(2), flags),
      allowPositionals: true,
      options
    });
  } catch (error) {
    process.stdout.write(
      `${JSON.stringify({ ok: false, error: "bad-arguments", message: error.message })}
`
    );
    process.exit(2);
  }
}
__name(parseCommandLine, "parseCommandLine");
var { values, positionals } = parseCommandLine();
function keepUntil(value) {
  if (value === void 0) {
    throw new Error("--for is required: a duration such as 30d, forever, or default");
  }
  if (value === "forever" || value === "default") {
    return value;
  }
  return { ms: parseDuration(value, "--for") };
}
__name(keepUntil, "keepUntil");
var print = /* @__PURE__ */ __name((result) => {
  process.stdout.write(`${JSON.stringify(result)}
`);
}, "print");
async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
__name(readStdin, "readStdin");
function formatOptions() {
  const format = values.format;
  if (format !== void 0 && !TEXT_FORMATS.includes(format)) {
    throw new Error(`--format must be one of ${TEXT_FORMATS.join(", ")}`);
  }
  let linkPreview;
  const preview = values["link-preview"];
  if (preview !== void 0) {
    let parsed;
    try {
      parsed = JSON.parse(preview);
    } catch {
      throw new Error('--link-preview must be false, true or JSON such as {"large":true}');
    }
    linkPreview = parseLinkPreview(parsed);
  }
  return {
    ...format !== void 0 && { format },
    ...linkPreview !== void 0 && { linkPreview },
    ...values.pin === true && { pin: true }
  };
}
__name(formatOptions, "formatOptions");
function buttonOptions() {
  if (values.buttons === void 0) {
    if (values.once === true) {
      throw new Error("--once needs --buttons");
    }
    if (values.who !== void 0) {
      throw new Error("--who needs --buttons");
    }
    return {};
  }
  const who = values.who === void 0 ? void 0 : parseButtonWho(values.who, "--who");
  let buttons;
  try {
    buttons = JSON.parse(values.buttons);
  } catch {
    throw new Error('--buttons must be JSON: rows of buttons, such as [[{"text":"Yes"}]]');
  }
  return {
    buttons: parseButtons(buttons),
    ...values.once === true && { once: true },
    ...who !== void 0 && { who }
  };
}
__name(buttonOptions, "buttonOptions");
function ephemeralOptions() {
  const toUserId = integer("to-user", values["to-user"]);
  const replyToEphemeral = integer("reply-to-ephemeral", values["reply-to-ephemeral"]);
  return {
    ...toUserId !== void 0 && { toUserId },
    ...replyToEphemeral !== void 0 && { replyToEphemeral }
  };
}
__name(ephemeralOptions, "ephemeralOptions");
function integer(name, value) {
  if (value === void 0 || value === "") {
    return void 0;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`--${name} must be an integer`);
  }
  return parsed;
}
__name(integer, "integer");
function projectFileName() {
  return values["project-file"] || "the project's teleclaude file";
}
__name(projectFileName, "projectFileName");
function withMeter(body) {
  if (values.meter === void 0) {
    return body;
  }
  let meter;
  try {
    meter = JSON.parse(values.meter);
  } catch {
    throw new Error('--meter must be JSON such as {"route":"agent","models":[...]}');
  }
  return { ...body, meter: parseMeter(meter) };
}
__name(withMeter, "withMeter");
async function request(verb, sessionId) {
  switch (verb) {
    case "meter":
      if (values.meter === void 0) {
        throw new Error("--meter is required");
      }
      return { type: "meter", sessionId };
    case "usage": {
      const range = values.range ?? "today";
      const by = values.by ?? "model";
      if (!USAGE_RANGES.includes(range)) {
        throw new Error(`--range must be ${USAGE_RANGES.join(", ")}`);
      }
      if (!USAGE_BYS.includes(by)) {
        throw new Error(`--by must be ${USAGE_BYS.join(", ")}`);
      }
      return { type: "usage", sessionId, range, by };
    }
    case "attach":
      return {
        type: "attach",
        sessionId,
        ...values["if-unattached"] === true && { ifUnattached: true },
        ...values.resume === true && { resume: true }
      };
    case "detach":
    case "status":
    case "health":
      return { type: verb, sessionId };
    case "metrics":
      if (values.format !== void 0 && !["json", "prometheus"].includes(values.format)) {
        throw new Error("--format must be json or prometheus");
      }
      return { type: verb, sessionId };
    case "resume":
      return { type: "resume-polling", sessionId };
    case "delegation": {
      const mode = values.mode;
      if (mode === void 0 || !DELEGATE_MODES.includes(mode)) {
        throw new Error(`--mode must be one of ${DELEGATE_MODES.join(", ")}`);
      }
      return {
        type: "delegation",
        sessionId,
        mode,
        ...values.model !== void 0 && values.model !== "" && { model: values.model }
      };
    }
    case "tags": {
      if (values.set !== true) {
        return { type: "tags", sessionId };
      }
      let overrides;
      try {
        overrides = JSON.parse(await readStdin());
      } catch {
        throw new Error("tags --set reads a JSON list of overrides on stdin");
      }
      return { type: "tags", sessionId, overrides };
    }
    case "managed-bots": {
      let ask;
      try {
        ask = JSON.parse(await readStdin());
      } catch {
        throw new Error('managed-bots reads a JSON object on stdin, such as {"action":"list"}');
      }
      if (ask === null || typeof ask !== "object" || Array.isArray(ask)) {
        throw new Error('managed-bots reads a JSON object on stdin, such as {"action":"list"}');
      }
      return { ...ask, type: "bots", sessionId };
    }
    case "access":
      return {
        type: "access",
        sessionId,
        action: values.action ?? "list",
        ...values.target !== void 0 && { target: values.target },
        ...values.who !== void 0 && { who: values.who },
        ...values.scope !== void 0 && { scope: values.scope }
      };
    case "settings": {
      let settings;
      try {
        settings = JSON.parse(await readStdin());
      } catch {
        throw new Error("settings reads a JSON object on stdin");
      }
      return { type: "settings", sessionId, settings };
    }
    case "commands": {
      const project = parseProjectFile(await readStdin(), projectFileName(), values.project);
      return { type: "commands", sessionId, commands: project.commands };
    }
    case "history":
    case "history-count": {
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      const range = historyRange({
        afterInstruction: values["after-instruction"],
        ids: values.ids,
        last: values.last,
        sinceId: values["since-id"],
        fromId: values["from-id"],
        toId: values["to-id"],
        since: values.since,
        until: values.until
      });
      return {
        type: verb,
        sessionId,
        range,
        ...chatId !== void 0 && { chatId },
        ...threadId !== void 0 && { threadId },
        ...values.unread === true && { unread: true },
        ...values.kept === true && { kept: true },
        ...values.pinned === true && { pinned: true },
        ...values.tag !== void 0 && { tag: values.tag }
      };
    }
    case "keep": {
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      const ephemeralId = integer("ephemeral", values.ephemeral);
      const rangeOptions = {
        ids: values.ids,
        last: values.last,
        sinceId: values["since-id"],
        fromId: values["from-id"],
        toId: values["to-id"],
        since: values.since,
        until: values.until
      };
      const given = Object.values(rangeOptions).some((value) => value !== void 0);
      if (ephemeralId !== void 0 && given) {
        throw new Error("give --ephemeral or a range, not both");
      }
      if (ephemeralId === void 0 && !given) {
        throw new Error(
          "say which messages: --ids, --last, --since-id, --from-id/--to-id, --since or --ephemeral"
        );
      }
      return {
        type: "keep",
        sessionId,
        // An ephemeral message is found by its id alone, anywhere in the chat.
        range: ephemeralId !== void 0 ? { kind: "ids" } : historyRange(rangeOptions),
        ...ephemeralId !== void 0 && { ephemeralId },
        ...chatId !== void 0 && { chatId },
        ...threadId !== void 0 && { threadId },
        until: keepUntil(values.for)
      };
    }
    case "pins": {
      const action = values.action ?? "list";
      if (!PINS_ACTIONS.includes(action)) {
        throw new Error(`--action must be one of ${PINS_ACTIONS.join(", ")}`);
      }
      const chatId = integer("chat", values.chat);
      const limit = integer("limit", values.limit);
      const messageIds = values.ids === void 0 || values.ids === "" ? void 0 : values.ids.split(",").map((part) => {
        const id = integer("ids", part.trim());
        if (id === void 0 || id <= 0) {
          throw new Error("--ids must be message ids separated by commas");
        }
        return id;
      });
      const before = values.before === void 0 ? void 0 : parseTimePoint(values.before, Date.now(), "before");
      return {
        type: "pins",
        sessionId,
        action,
        ...chatId !== void 0 && { chatId },
        ...messageIds !== void 0 && { messageIds },
        ...before !== void 0 && { before },
        ...limit !== void 0 && { limit }
      };
    }
    case "download": {
      const messageId = integer("message", values.message);
      if (messageId === void 0) {
        throw new Error("--message is required");
      }
      if (!values.dir) {
        throw new Error("--dir is required: the directory to write the file to");
      }
      const chatId = integer("chat", values.chat);
      return {
        type: "download",
        sessionId,
        messageId,
        dir: values.dir,
        ...chatId !== void 0 && { chatId }
      };
    }
    case "transcribe": {
      const messageId = integer("message", values.message);
      if (messageId === void 0) {
        throw new Error("--message is required");
      }
      const chatId = integer("chat", values.chat);
      return {
        type: "transcribe",
        sessionId,
        messageId,
        ...chatId !== void 0 && { chatId },
        ...values.retry === true && { retry: true }
      };
    }
    case "send-media": {
      let body;
      try {
        body = JSON.parse(await readStdin());
      } catch {
        throw new Error("send-media reads a JSON object on stdin");
      }
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      return {
        ...body,
        type: "send-media",
        sessionId,
        ...chatId !== void 0 && { chatId },
        ...threadId !== void 0 && { threadId },
        ...ephemeralOptions()
      };
    }
    case "poll": {
      let input;
      try {
        input = JSON.parse(await readStdin());
      } catch {
        throw new Error("the poll settings must be JSON");
      }
      if (input === null || typeof input !== "object" || Array.isArray(input)) {
        throw new Error("the poll settings must be a JSON object");
      }
      const { notify_reactions: notify, ...settings } = input;
      return {
        type: "poll-create",
        sessionId,
        poll: pollSpecFromTool(settings),
        ...notify === true && { notifyReactions: true }
      };
    }
    case "poll-close":
    case "poll-results": {
      if (!values.poll) {
        throw new Error("--poll is required");
      }
      return { type: verb, sessionId, pollId: values.poll };
    }
    case "polls":
      return { type: "polls", sessionId, ...values.open === true && { open: true } };
    case "contacts": {
      const kind = values.kind ?? "all";
      if (kind !== "users" && kind !== "groups" && kind !== "all") {
        throw new Error("--kind must be users, groups or all");
      }
      const limit = integer("limit", values.limit);
      return { type: "contacts", sessionId, kind, limit: limit ?? 50 };
    }
    case "logs": {
      const text2 = (await readStdin()).trim();
      let raw = {};
      if (text2 !== "") {
        try {
          raw = JSON.parse(text2);
        } catch {
          throw new Error("the logs query on stdin must be JSON");
        }
      }
      const now = Date.now();
      for (const key of ["since", "until"]) {
        if (typeof raw[key] === "string") {
          raw[key] = parseTimePoint(raw[key], now, key);
        }
      }
      return { type: "logs", sessionId, query: parseLogsQuery(raw) };
    }
    case "topics": {
      const chatId = integer("chat", values.chat);
      return { type: "topics", sessionId, ...chatId !== void 0 && { chatId } };
    }
    case "info": {
      const chatId = integer("chat", values.chat);
      return { type: "info", sessionId, ...chatId !== void 0 && { chatId } };
    }
    case "react": {
      const messageId = integer("message", values.message);
      if (messageId === void 0) {
        throw new Error("--message is required");
      }
      const chatId = integer("chat", values.chat);
      const custom = values["custom-emoji"];
      if (custom !== void 0 && custom !== "" && !CUSTOM_EMOJI_ID.test(custom)) {
        throw new Error("--custom-emoji must be a custom emoji id (digits)");
      }
      if (custom !== void 0 && custom !== "" && values.emoji !== void 0 && values.emoji !== "") {
        throw new Error("give --emoji or --custom-emoji, not both");
      }
      return {
        type: "react",
        sessionId,
        messageId,
        ...chatId !== void 0 && { chatId },
        ...values.emoji !== void 0 && values.emoji !== "" && { emoji: values.emoji },
        ...values["custom-emoji"] !== void 0 && values["custom-emoji"] !== "" && { customEmojiId: values["custom-emoji"] }
      };
    }
    case "chat-action": {
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      const stop = values.stop === true;
      const action = values.action;
      if (stop && action !== void 0) {
        throw new Error("give --action or --stop, not both");
      }
      if (!stop && !isChatAction(action)) {
        throw new Error(`--action must be one of ${CHAT_ACTIONS.join(", ")} (or --stop)`);
      }
      const seconds = integer("seconds", values.seconds);
      const maxSeconds = CHAT_ACTION_MAX_MS / 1e3;
      if (seconds !== void 0 && (seconds < 1 || seconds > maxSeconds)) {
        throw new Error(`--seconds must be between 1 and ${maxSeconds}`);
      }
      return {
        type: "chat-action",
        sessionId,
        ...chatId !== void 0 && { chatId },
        ...threadId !== void 0 && { threadId },
        ...stop || !isChatAction(action) ? { stop: true } : { action },
        ...seconds !== void 0 && !stop && { durationMs: seconds * 1e3 }
      };
    }
    case "reactions-subscribe":
    case "reactions-unsubscribe": {
      const chatId = integer("chat", values.chat);
      const messageId = integer("message", values.message);
      return {
        type: verb,
        sessionId,
        ...chatId !== void 0 && { chatId },
        ...messageId !== void 0 && { messageId }
      };
    }
    case "send": {
      const text2 = await readStdin();
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      return {
        type: "send",
        sessionId,
        text: text2,
        ...chatId !== void 0 && { chatId },
        ...threadId !== void 0 && { threadId },
        ...values["notify-reactions"] === true && { notifyReactions: true },
        ...ephemeralOptions(),
        ...buttonOptions(),
        ...formatOptions(),
        ...values.silent === true && { silent: true },
        ...values.via !== void 0 && { via: values.via }
      };
    }
    case "welcome-post": {
      const text2 = await readStdin();
      const welcomeId = integer("welcome", values.welcome);
      if (welcomeId === void 0) {
        throw new Error("--welcome is required: the welcome request's id");
      }
      if (values.by !== "triage" && values.by !== "delegate") {
        throw new Error("--by must be triage or delegate");
      }
      return {
        type: "welcome-post",
        sessionId,
        welcomeId,
        text: text2,
        by: values.by,
        ...values.photo !== void 0 && { photo: values.photo }
      };
    }
    case "guard-decide": {
      const reason = await readStdin();
      const requestId = integer("request", values.request);
      if (requestId === void 0) {
        throw new Error("--request is required: the guard request's id");
      }
      const decision = values.decision;
      if (decision !== "approve" && decision !== "decline" && decision !== "queue") {
        throw new Error("--decision must be approve, decline or queue");
      }
      return {
        type: "guard-decide",
        sessionId,
        requestId,
        decision,
        ...reason.trim() !== "" && { reason: reason.trim() }
      };
    }
    case "edit": {
      let body;
      try {
        body = JSON.parse(await readStdin());
      } catch {
        throw new Error('edit reads a JSON object on stdin, such as {"messageId":42,"text":"\u2026"}');
      }
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new Error("edit reads a JSON object on stdin");
      }
      const chatId = integer("chat", values.chat);
      return {
        ...body,
        type: "edit",
        sessionId,
        ...chatId !== void 0 && { chatId }
      };
    }
    case "delete-own": {
      const chatId = integer("chat", values.chat);
      const ephemeralId = integer("ephemeral", values.ephemeral);
      const ids = values.ids === void 0 ? void 0 : values.ids.split(",").map((id) => integer("ids", id.trim()));
      return {
        type: "delete-own",
        sessionId,
        ...chatId !== void 0 && { chatId },
        ...ids !== void 0 && { messageIds: ids },
        ...ephemeralId !== void 0 && { ephemeralId }
      };
    }
    case "forward": {
      if (values.ids === void 0) {
        throw new Error("--ids is required: the message ids to forward, such as 42,43");
      }
      const fromChatId = integer("from-chat", values["from-chat"]);
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      const messageIds = values.ids.split(",").map((id) => integer("ids", id.trim()));
      return {
        type: "forward",
        sessionId,
        messageIds,
        ...fromChatId !== void 0 && { fromChatId },
        ...chatId !== void 0 && { chatId },
        ...threadId !== void 0 && { threadId },
        ...values.copy === true && { copy: true },
        ...values.protect === true && { protect: true },
        ...values.silent === true && { silent: true }
      };
    }
    case "draft": {
      const text2 = await readStdin();
      const draftId = integer("draft-id", values["draft-id"]);
      if (draftId === void 0) {
        throw new Error("--draft-id is required: a positive number naming the draft");
      }
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      return {
        type: "draft",
        sessionId,
        draftId,
        text: text2,
        ...chatId !== void 0 && { chatId },
        ...threadId !== void 0 && { threadId }
      };
    }
    case "admin": {
      let action;
      try {
        action = JSON.parse(await readStdin());
      } catch {
        throw new Error(
          'admin reads the action as JSON on stdin, such as {"kind":"pin","messageId":42}'
        );
      }
      const chatId = integer("chat", values.chat);
      return {
        type: "admin",
        sessionId,
        ...chatId !== void 0 && { chatId },
        action: parseAdminAction(action)
      };
    }
    case "widget": {
      let action;
      try {
        action = JSON.parse(await readStdin());
      } catch {
        throw new Error(
          'widget reads the action as JSON on stdin, such as {"kind":"create","layoutPath":"/tmp/w.html"}'
        );
      }
      const chatId = integer("chat", values.chat);
      return {
        type: "widget",
        sessionId,
        ...chatId !== void 0 && { chatId },
        action: parseWidgetAction(action)
      };
    }
    case "permission": {
      let action;
      try {
        action = JSON.parse(await readStdin());
      } catch {
        throw new Error(
          'permission reads the action as JSON on stdin, such as {"kind":"wait","requestId":3,"waitMs":5000}'
        );
      }
      return { type: "permission", sessionId, action: parsePermissionAction(action) };
    }
    case "button-presses": {
      const messageId = integer("message", values.message);
      if (messageId === void 0) {
        throw new Error("--message is required: the bot's message with the buttons");
      }
      const chatId = integer("chat", values.chat);
      return {
        type: "button-presses",
        sessionId,
        messageId,
        ...chatId !== void 0 && { chatId }
      };
    }
    default:
      throw new Error(
        `unknown command "${verb}"; use attach, detach, status, health, metrics, doctor, resume, send, edit, delete-own, admin, button-presses, info, react, chat-action, reactions-subscribe, reactions-unsubscribe, history, history-count, keep, pins, logs, contacts, topics, download, transcribe, send-media, poll, poll-close, poll-results, polls, widget, delegation, commands, delegate-settings, widget-settings, resumable or bots`
      );
  }
}
__name(request, "request");
async function transcription(action) {
  const config = await loadConfig();
  const bot = values.bot ? config.bots.get(values.bot) : resolveBot(config, { projectDir: values.project });
  if (bot === void 0) {
    throw new Error(`no bot "${values.bot}" is configured`);
  }
  const settings = bot.transcribe;
  if (action === "status") {
    print({ ok: true, bot: bot.name, transcription: await envStatus(settings) });
    return 0;
  }
  if (action !== "install" && action !== "uninstall") {
    throw new Error(`unknown transcription action "${action}"; use status, install or uninstall`);
  }
  if (settings === void 0) {
    throw new Error(
      `transcription is not set up for ${bot.name}: add a transcribe section to the config`
    );
  }
  if (settings.kind !== "managed") {
    throw new Error(
      `${bot.name} uses its own transcribe command; teleclaude only installs its managed environment`
    );
  }
  if (action === "install") {
    await installEnv(settings, { progress: /* @__PURE__ */ __name((line) => print({ progress: line }), "progress") });
  } else {
    const removed = await uninstallEnv(settings.venv);
    print({ progress: removed ? `removed ${settings.venv}` : `${settings.venv} was not there` });
  }
  print({ ok: true, bot: bot.name, transcription: await envStatus(settings) });
  return 0;
}
__name(transcription, "transcription");
async function resumableBots(sessionId) {
  const config = await loadConfig();
  const found = [];
  for (const bot of config.bots.values()) {
    if (bot.setupMode) {
      continue;
    }
    const record = readResumable(storePath(bot.fileKey), sessionId);
    if (record !== void 0) {
      found.push({
        bot: bot.name,
        label: record.label,
        ...record.endedAt !== void 0 && { droppedAt: record.endedAt }
      });
    }
  }
  return found;
}
__name(resumableBots, "resumableBots");
async function askSidecar(bot) {
  let connection;
  try {
    connection = await SidecarConnection.connect(botPaths(bot.fileKey).socket);
  } catch {
    return void 0;
  }
  try {
    const sessionId = values.session || "ctl";
    const answers = {};
    const status = await connection.request({ type: "status", sessionId });
    if (status.status !== void 0) {
      answers.status = status.status;
    }
    try {
      const health = await connection.request({ type: "health", sessionId });
      if (health.health !== void 0) {
        answers.health = health.health;
      }
    } catch {
    }
    try {
      const info = await connection.request({ type: "info", sessionId });
      if (info.info?.kind === "bot") {
        answers.bot = info.info.info.bot;
      }
    } catch (error) {
      answers.botError = error.message;
    }
    return answers;
  } finally {
    connection.close();
  }
}
__name(askSidecar, "askSidecar");
async function doctor() {
  const uid = process.getuid?.();
  const report = await runDoctor({
    configFile: defaultConfigPath(),
    nodeVersion: process.versions.node,
    pluginRoot: pluginRoot() ?? process.cwd(),
    build: readBuild(),
    runtimeDir: runtimeDir(),
    dataDir: dataDir(),
    telemetryDir: /* @__PURE__ */ __name((bot) => bot.telemetry.dir ?? defaultTelemetryDir(), "telemetryDir"),
    startupLog: path9.join(homedir4(), ".local", "state", "teleclaude", "plugin-start.log"),
    ask: askSidecar,
    transcription: /* @__PURE__ */ __name((bot) => envStatus(bot.transcribe), "transcription"),
    now: Date.now,
    ...uid !== void 0 && { uid },
    ...values.bot && { only: values.bot }
  });
  print({ ok: true, doctor: report });
  return doctorExitCode(report.status);
}
__name(doctor, "doctor");
async function main() {
  const [verb = ""] = positionals;
  if (verb === "doctor") {
    return doctor();
  }
  if (verb === "bots") {
    print({ ok: true, ...await listBots(values.project) });
    return 0;
  }
  if (verb === "transcription") {
    return transcription(positionals[1] ?? "status");
  }
  if (verb === "restart") {
    const target2 = await resolveTarget(values.project, values.bot);
    try {
      const outcome = await restartSidecar(target2.paths, { sessionId: values.session || "ctl" });
      print({ ok: true, bot: target2.bot.name, ...outcome });
      return 0;
    } catch (error) {
      if (error instanceof RestartError) {
        print({ ok: false, bot: target2.bot.name, error: "restart-failed", message: error.message });
        return 1;
      }
      throw error;
    }
  }
  if (verb === "resumable") {
    if (!values.session) {
      throw new Error("--session is required");
    }
    print({ ok: true, resumable: await resumableBots(values.session) });
    return 0;
  }
  if (verb === "widget-settings") {
    print({ ok: true, ...await widgetSettings(values.project, values.bot) });
    return 0;
  }
  if (verb === "delegate-settings") {
    const projectFile = values["project-file"] === void 0 ? void 0 : { text: await readStdin(), where: projectFileName() };
    print({ ok: true, ...await delegateSettings(values.project, values.bot, projectFile) });
    return 0;
  }
  const sessionId = values.session || (verb === "health" || verb === "metrics" || verb === "usage" ? "ctl" : void 0);
  if (!sessionId) {
    throw new Error("--session is required");
  }
  const body = withMeter(await request(verb, sessionId));
  const target = await resolveTarget(values.project, values.bot);
  let connection;
  try {
    connection = await SidecarConnection.connect(target.paths.socket);
  } catch {
    if (verb === "status") {
      print({ ok: true, bot: target.bot.name, running: false });
      return 0;
    }
    if (verb === "health") {
      print({
        ok: true,
        bot: target.bot.name,
        running: false,
        health: {
          status: "down",
          checks: [{ name: "sidecar", status: "down", detail: "no sidecar is running" }]
        }
      });
      return healthExitCode("down");
    }
    print({
      ok: false,
      error: "not-running",
      message: `no sidecar is running for bot ${target.bot.name}; is the session's bridge up?`
    });
    return 1;
  }
  try {
    const reply = await connection.request(body);
    if (body.type === "metrics" && values.format === "prometheus") {
      process.stdout.write(renderPrometheus(reply.metrics ?? []));
      return 0;
    }
    print({
      ok: true,
      bot: target.bot.name,
      running: true,
      ...reply,
      ...body.type === "commands" && { commands: Object.keys(body.commands) },
      ...reply.usage !== void 0 && { usageText: formatUsage(reply.usage) }
    });
    return reply.health === void 0 ? 0 : healthExitCode(reply.health.status);
  } catch (error) {
    if (error instanceof SidecarError) {
      print({ ok: false, error: error.code, message: error.message });
      return 1;
    }
    throw error;
  } finally {
    connection.close();
  }
}
__name(main, "main");
main().then(
  (code) => process.exit(code),
  (error) => {
    print({ ok: false, error: "failed", message: error.message });
    process.exit(1);
  }
);
//# sourceMappingURL=ctl.mjs.map
