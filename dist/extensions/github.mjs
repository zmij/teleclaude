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
    var isMap = /* @__PURE__ */ __name((node) => !!node && typeof node === "object" && node[NODE_TYPE] === MAP, "isMap");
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
    exports.isMap = isMap;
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
    function visit_(key, node, visitor, path3) {
      const ctrl = callVisitor(key, node, visitor, path3);
      if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
        replaceNode(key, path3, ctrl);
        return visit_(key, ctrl, visitor, path3);
      }
      if (typeof ctrl !== "symbol") {
        if (identity.isCollection(node)) {
          path3 = Object.freeze(path3.concat(node));
          for (let i = 0; i < node.items.length; ++i) {
            const ci = visit_(i, node.items[i], visitor, path3);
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
          path3 = Object.freeze(path3.concat(node));
          const ck = visit_("key", node.key, visitor, path3);
          if (ck === BREAK)
            return BREAK;
          else if (ck === REMOVE)
            node.key = null;
          const cv = visit_("value", node.value, visitor, path3);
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
    async function visitAsync_(key, node, visitor, path3) {
      const ctrl = await callVisitor(key, node, visitor, path3);
      if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
        replaceNode(key, path3, ctrl);
        return visitAsync_(key, ctrl, visitor, path3);
      }
      if (typeof ctrl !== "symbol") {
        if (identity.isCollection(node)) {
          path3 = Object.freeze(path3.concat(node));
          for (let i = 0; i < node.items.length; ++i) {
            const ci = await visitAsync_(i, node.items[i], visitor, path3);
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
          path3 = Object.freeze(path3.concat(node));
          const ck = await visitAsync_("key", node.key, visitor, path3);
          if (ck === BREAK)
            return BREAK;
          else if (ck === REMOVE)
            node.key = null;
          const cv = await visitAsync_("value", node.value, visitor, path3);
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
    function callVisitor(key, node, visitor, path3) {
      if (typeof visitor === "function")
        return visitor(key, node, path3);
      if (identity.isMap(node))
        return visitor.Map?.(key, node, path3);
      if (identity.isSeq(node))
        return visitor.Seq?.(key, node, path3);
      if (identity.isPair(node))
        return visitor.Pair?.(key, node, path3);
      if (identity.isScalar(node))
        return visitor.Scalar?.(key, node, path3);
      if (identity.isAlias(node))
        return visitor.Alias?.(key, node, path3);
      return void 0;
    }
    __name(callVisitor, "callVisitor");
    function replaceNode(key, path3, node) {
      const parent = path3[path3.length - 1];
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
        const map = ctx.schema[identity.MAP].createNode?.(ctx.schema, null, ctx);
        map.items.push(value2);
        return map;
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
    function collectionFromPath(schema, path3, value2) {
      let v = value2;
      for (let i = path3.length - 1; i >= 0; --i) {
        const k = path3[i];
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
    var isEmptyPath = /* @__PURE__ */ __name((path3) => path3 == null || typeof path3 === "object" && !!path3[Symbol.iterator]().next().done, "isEmptyPath");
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
      addIn(path3, value2) {
        if (isEmptyPath(path3))
          this.add(value2);
        else {
          const [key, ...rest] = path3;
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
      deleteIn(path3) {
        const [key, ...rest] = path3;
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
      getIn(path3, keepScalar) {
        const [key, ...rest] = path3;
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
      hasIn(path3) {
        const [key, ...rest] = path3;
        if (rest.length === 0)
          return this.has(key);
        const node = this.get(key, true);
        return identity.isCollection(node) ? node.hasIn(rest) : false;
      }
      /**
       * Sets a value in this collection. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       */
      setIn(path3, value2) {
        const [key, ...rest] = path3;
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
    function addMergeToJSMap(ctx, map, value2) {
      const source = resolveAliasValue(ctx, value2);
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
    function mergeValue(ctx, map, value2) {
      const source = resolveAliasValue(ctx, value2);
      if (!identity.isMap(source))
        throw new Error("Merge sources must be maps or map aliases");
      const srcMap = source.toJSON(null, ctx, Map);
      for (const [key, value3] of srcMap) {
        if (map instanceof Map) {
          if (!map.has(key))
            map.set(key, value3);
        } else if (map instanceof Set) {
          map.add(key);
        } else if (!Object.prototype.hasOwnProperty.call(map, key)) {
          Object.defineProperty(map, key, {
            value: value3,
            writable: true,
            enumerable: true,
            configurable: true
          });
        }
      }
      return map;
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
    function addPairToJSMap(ctx, map, { key, value: value2 }) {
      if (identity.isNode(key) && key.addToJSMap)
        key.addToJSMap(ctx, map, value2);
      else if (merge.isMergeKey(ctx, key))
        merge.addMergeToJSMap(ctx, map, value2);
      else {
        const jsKey = toJS.toJS(key, "", ctx);
        if (map instanceof Map) {
          map.set(jsKey, toJS.toJS(value2, jsKey, ctx));
        } else if (map instanceof Set) {
          map.add(jsKey);
        } else {
          const stringKey = stringifyKey(key, jsKey, ctx);
          const jsValue = toJS.toJS(value2, stringKey, ctx);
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
        const add = /* @__PURE__ */ __name((key, value2) => {
          if (typeof replacer === "function")
            value2 = replacer.call(obj, key, value2);
          else if (Array.isArray(replacer) && !replacer.includes(key))
            return;
          if (value2 !== void 0 || keepUndefined)
            map.items.push(Pair.createPair(key, value2, ctx));
        }, "add");
        if (obj instanceof Map) {
          for (const [key, value2] of obj)
            add(key, value2);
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
      set(key, value2) {
        this.add(new Pair.Pair(key, value2), true);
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
          pairs2.items.push(Pair.createPair(key, value2, ctx));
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
          let key, value2;
          if (identity.isPair(pair)) {
            key = toJS.toJS(pair.key, "", ctx);
            value2 = toJS.toJS(pair.value, key, ctx);
          } else {
            key = toJS.toJS(pair, "", ctx);
          }
          if (map.has(key))
            throw new Error("Ordered maps must not include duplicate keys");
          map.set(key, value2);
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
      identify: /* @__PURE__ */ __name((value2) => value2 instanceof Map, "identify"),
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
      set(key, value2) {
        if (typeof value2 !== "boolean")
          throw new Error(`Expected boolean value for set(key, value) in a YAML set, not ${typeof value2}`);
        const prev = YAMLMap.findPair(this.items, key);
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
    var Document = class _Document {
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
      addIn(path3, value2) {
        if (assertCollection(this.contents))
          this.contents.addIn(path3, value2);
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
      deleteIn(path3) {
        if (Collection.isEmptyPath(path3)) {
          if (this.contents == null)
            return false;
          this.contents = null;
          return true;
        }
        return assertCollection(this.contents) ? this.contents.deleteIn(path3) : false;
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
      getIn(path3, keepScalar) {
        if (Collection.isEmptyPath(path3))
          return !keepScalar && identity.isScalar(this.contents) ? this.contents.value : this.contents;
        return identity.isCollection(this.contents) ? this.contents.getIn(path3, keepScalar) : void 0;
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
      hasIn(path3) {
        if (Collection.isEmptyPath(path3))
          return this.contents !== void 0;
        return identity.isCollection(this.contents) ? this.contents.hasIn(path3) : false;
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
      setIn(path3, value2) {
        if (Collection.isEmptyPath(path3)) {
          this.contents = value2;
        } else if (this.contents == null) {
          this.contents = Collection.collectionFromPath(this.schema, Array.from(path3), value2);
        } else if (assertCollection(this.contents)) {
          this.contents.setIn(path3, value2);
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
    var YAMLMap = require_YAMLMap();
    var YAMLSeq = require_YAMLSeq();
    var resolveEnd = require_resolve_end();
    var resolveProps = require_resolve_props();
    var utilContainsNewline = require_util_contains_newline();
    var utilMapIncludes = require_util_map_includes();
    var blockMsg = "Block collections are not allowed within flow collections";
    var isBlock = /* @__PURE__ */ __name((token) => token && (token.type === "block-map" || token.type === "block-seq"), "isBlock");
    function resolveFlowCollection({ composeNode, composeEmptyNode }, ctx, fc, onError, tag) {
      const isMap = fc.start.source === "{";
      const fcName = isMap ? "flow map" : "flow sequence";
      const NodeClass = tag?.nodeClass ?? (isMap ? YAMLMap.YAMLMap : YAMLSeq.YAMLSeq);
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
          if (!isMap && ctx.options.strict && utilContainsNewline.containsNewline(key))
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
        if (!isMap && !sep && !props.found) {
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
            if (!isMap && !props.found && ctx.options.strict) {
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
          if (isMap) {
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
      const expectedEnd = isMap ? "}" : "]";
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
      const _onError = /* @__PURE__ */ __name((rel, code, msg) => onError(offset + rel, code, msg), "_onError");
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
    var Document = require_Document();
    var composeNode = require_compose_node();
    var resolveEnd = require_resolve_end();
    var resolveProps = require_resolve_props();
    function composeDoc(options, directives, { offset, start, value: value2, end }, onError) {
      const opts = Object.assign({ _directives: directives }, options);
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
    visit.itemAtPath = (cst, path3) => {
      let item = cst;
      for (const [field, index] of path3) {
        const tok = item?.[field];
        if (tok && "items" in tok) {
          item = tok.items[index];
        } else
          return void 0;
      }
      return item;
    };
    visit.parentCollection = (cst, path3) => {
      const parent = visit.itemAtPath(cst, path3.slice(0, -1));
      const field = path3[path3.length - 1][0];
      const coll = parent?.[field];
      if (coll && "items" in coll)
        return coll;
      throw new Error("Parent collection not found");
    };
    function _visit(path3, item, visitor) {
      let ctrl = visitor(item, path3);
      if (typeof ctrl === "symbol")
        return ctrl;
      for (const field of ["key", "value"]) {
        const token = item[field];
        if (token && "items" in token) {
          for (let i = 0; i < token.items.length; ++i) {
            const ci = _visit(Object.freeze(path3.concat([[field, i]])), token.items[i], visitor);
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
            ctrl = ctrl(item, path3);
        }
      }
      return typeof ctrl === "function" ? ctrl(item, path3) : ctrl;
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
    function parseDocument(source, options = {}) {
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
    __name(parseDocument, "parseDocument");
    function parse2(src, reviver, options) {
      let _reviver = void 0;
      if (typeof reviver === "function") {
        _reviver = reviver;
      } else if (options === void 0 && reviver && typeof reviver === "object") {
        options = reviver;
      }
      const doc = parseDocument(src, options);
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
    __name(parse2, "parse");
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
      return new Document.Document(value2, _replacer, options).toString(options);
    }
    __name(stringify, "stringify");
    exports.parse = parse2;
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

// extensions/github/index.ts
import { DatabaseSync } from "node:sqlite";

// src/extension-sdk/index.ts
function defineExtension(definition) {
  return definition;
}
__name(defineExtension, "defineExtension");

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
var GITHUB_USER_ACTIONS = ["approve"];
var GITHUB_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}$/;
var DEFAULT_TOKEN_TTL_MINUTES = 50;
var KEYS = [
  "apps",
  "token-env",
  "token-file",
  "token-command",
  "token-ttl-minutes",
  "repos",
  "user-auth"
];
var USER_AUTH_KEYS = ["key-file", "actions", "client-id", "client-secret-file"];
var APP_KEYS = ["name", "app-id", "key", "client-id", "client-secret-file"];
var APP_NAME = /^[a-z0-9][a-z0-9-]{0,38}$/;
var CLIENT_ID = /^[A-Za-z0-9.]{8,64}$/;
var LEGACY_SIGN_IN_APP = "user-auth";
function parseGithubAccess(value2, where, resolvePath) {
  if (value2 === null || typeof value2 !== "object" || Array.isArray(value2)) {
    throw new Error(`${where} must be a map`);
  }
  const map = value2;
  for (const key of Object.keys(map)) {
    if (key === "app") {
      throw new Error(
        `${where}.app: the bot's GitHub Apps are listed in ${where}.apps ({name, app-id, key} each)`
      );
    }
    if (!KEYS.includes(key)) {
      throw new Error(`${where}: unknown ${key} (${KEYS.join(", ")})`);
    }
  }
  const given = ["token-env", "token-file", "token-command"].filter(
    (key) => map[key] !== void 0 && map[key] !== null
  );
  const apps = parseApps(map.apps, `${where}.apps`, resolvePath);
  if (given.length > 1 || given.length === 0 && apps.length === 0) {
    throw new Error(`${where} needs apps, or one of token-env, token-file or token-command`);
  }
  if (map["token-ttl-minutes"] !== void 0 && given[0] !== "token-command") {
    throw new Error(`${where}.token-ttl-minutes is for token-command`);
  }
  let token;
  if (given.length === 0) {
    token = void 0;
  } else if (given[0] === "token-env") {
    const name = map["token-env"];
    if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)) {
      throw new Error(`${where}.token-env must be the name of an environment variable`);
    }
    token = { kind: "env", name };
  } else if (given[0] === "token-file") {
    const file = map["token-file"];
    if (typeof file !== "string" || file.trim() === "") {
      throw new Error(`${where}.token-file must be the path of the token's file`);
    }
    token = { kind: "file", path: resolvePath(file.trim(), `${where}.token-file`) };
  } else {
    const command = map["token-command"];
    const argv = typeof command === "string" ? [command] : command;
    if (!Array.isArray(argv) || argv.length === 0 || argv.length > 20 || argv.some((part) => typeof part !== "string" || part === "")) {
      throw new Error(
        `${where}.token-command must be a program, or a list of the program and its arguments`
      );
    }
    const [program, ...args] = argv;
    const ttl = map["token-ttl-minutes"] ?? DEFAULT_TOKEN_TTL_MINUTES;
    if (typeof ttl !== "number" || !Number.isInteger(ttl) || ttl < 1 || ttl > 1440) {
      throw new Error(`${where}.token-ttl-minutes must be a whole number from 1 to 1440`);
    }
    token = {
      kind: "command",
      argv: [resolvePath(program, `${where}.token-command`), ...args],
      ttlMs: ttl * 6e4
    };
  }
  const repos = map.repos ?? [];
  if (!Array.isArray(repos)) {
    throw new Error(`${where}.repos must list the owner/name repositories apps may read`);
  }
  const list = [];
  for (const repo of repos) {
    if (typeof repo !== "string" || !GITHUB_REPO.test(repo)) {
      throw new Error(`${where}.repos: ${JSON.stringify(repo)} is not owner/name`);
    }
    const lower = repo.toLowerCase();
    if (!list.includes(lower)) {
      list.push(lower);
    }
  }
  const userAuth = map["user-auth"] === void 0 || map["user-auth"] === null ? void 0 : parseUserAuth(map["user-auth"], `${where}.user-auth`, resolvePath, apps);
  return {
    ...token !== void 0 && { token },
    apps,
    repos: list,
    ...userAuth !== void 0 && { userAuth }
  };
}
__name(parseGithubAccess, "parseGithubAccess");
function parseApps(value2, where, resolvePath) {
  if (value2 === void 0 || value2 === null) {
    return [];
  }
  if (!Array.isArray(value2) || value2.length === 0) {
    throw new Error(`${where} must list the bot's GitHub Apps ({name, app-id, key} each)`);
  }
  const apps = [];
  value2.forEach((entry, index) => {
    const app = parseApp(entry, `${where}[${index}]`, resolvePath);
    if (apps.some((other) => other.name === app.name)) {
      throw new Error(`${where}: two Apps are named ${app.name}; names must differ`);
    }
    apps.push(app);
  });
  return apps;
}
__name(parseApps, "parseApps");
function parseApp(value2, where, resolvePath) {
  if (value2 === null || typeof value2 !== "object" || Array.isArray(value2)) {
    throw new Error(`${where} must be a map with name, app-id and key`);
  }
  const map = value2;
  for (const key2 of Object.keys(map)) {
    if (!APP_KEYS.includes(key2)) {
      throw new Error(`${where}: unknown ${key2} (${APP_KEYS.join(", ")})`);
    }
  }
  const name = map.name;
  if (typeof name !== "string" || !APP_NAME.test(name)) {
    throw new Error(`${where}.name must name the App (lower-case letters, digits and -)`);
  }
  const at = `${where} (${name})`;
  const id = map["app-id"];
  const appId = typeof id === "number" ? String(id) : id;
  if (typeof appId !== "string" || !/^[1-9][0-9]{0,15}$/.test(appId)) {
    throw new Error(`${at}.app-id must be the App's numeric id (on its settings page)`);
  }
  const key = map.key;
  if (typeof key !== "string" || key.trim() === "") {
    throw new Error(`${at}.key must be the path of the App's private key (.pem)`);
  }
  const keyFile = resolvePath(key.trim(), `${at}.key`);
  const signIn = parseClient(map, at, resolvePath);
  return { name, appId, keyFile, ...signIn };
}
__name(parseApp, "parseApp");
function parseClient(map, where, resolvePath) {
  const hasClientId = map["client-id"] !== void 0 && map["client-id"] !== null;
  const hasSecret = map["client-secret-file"] !== void 0 && map["client-secret-file"] !== null;
  if (!hasClientId && !hasSecret) {
    return {};
  }
  if (hasClientId !== hasSecret) {
    throw new Error(
      `${where}: client-id and client-secret-file go together (for people's sign-in)`
    );
  }
  const clientId = map["client-id"];
  if (typeof clientId !== "string" || !CLIENT_ID.test(clientId)) {
    throw new Error(`${where}.client-id must be the GitHub App's client id`);
  }
  const secret = map["client-secret-file"];
  if (typeof secret !== "string" || secret.trim() === "") {
    throw new Error(`${where}.client-secret-file must be the path of a file`);
  }
  return {
    clientId,
    clientSecretFile: resolvePath(secret.trim(), `${where}.client-secret-file`)
  };
}
__name(parseClient, "parseClient");
function parseUserAuth(value2, where, resolvePath, apps) {
  if (value2 === null || typeof value2 !== "object" || Array.isArray(value2)) {
    throw new Error(`${where} must be a map`);
  }
  const map = value2;
  for (const key of Object.keys(map)) {
    if (!USER_AUTH_KEYS.includes(key)) {
      throw new Error(`${where}: unknown ${key} (key-file, actions)`);
    }
  }
  const signIn = apps.flatMap(
    (app) => app.clientId !== void 0 && app.clientSecretFile !== void 0 ? [{ name: app.name, clientId: app.clientId, clientSecretFile: app.clientSecretFile }] : []
  );
  const legacy = parseClient(map, where, resolvePath);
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
  const raw = map["key-file"];
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new Error(`${where}.key-file must be the path of a file`);
  }
  const keyFile = resolvePath(raw.trim(), `${where}.key-file`);
  if (signIn.some((app) => app.clientSecretFile === keyFile)) {
    throw new Error(`${where}: key-file must differ from the Apps' client-secret-file`);
  }
  const rawActions = map.actions ?? [];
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
  return { apps: signIn, keyFile, actions };
}
__name(parseUserAuth, "parseUserAuth");

// extensions/github/approve.ts
import { randomBytes as randomBytes2 } from "node:crypto";

// extensions/github/routes.ts
import { randomBytes } from "node:crypto";
var GITHUB_REPO_ROUTE = { read: "github", user: "github-user" };
var AUTH_RATE = { count: 20, windowMs: 6e4 };
var REQUEST_PATH = /^(\/[A-Za-z0-9._~-]+)*\/?$/;
function routeRepo(params) {
  return typeof params.repo === "string" ? params.repo.toLowerCase() : void 0;
}
__name(routeRepo, "routeRepo");
function checkRepo(params, known) {
  const problems = [];
  const unknown = Object.keys(params).filter((key) => !known.includes(key));
  if (unknown.length > 0) {
    problems.push(`unknown ${unknown.join(", ")} (type, ${known.join(", ")})`);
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
      const [status, text2] = APPROVE_REFUSALS[result.reason];
      return failure(
        status,
        result.reason,
        text2,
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
  return failure(
    404,
    "not_found",
    "github-user routes answer me, start, signout and pulls/<n>/approve"
  );
}
__name(userRoute, "userRoute");
function callbackPage() {
  return {
    path: "callback",
    session: false,
    handle: /* @__PURE__ */ __name(async (request) => {
      const app = request.app;
      const finish = `${app.mountPath}_tc/github/finish`;
      const nonce = randomBytes(16).toString("base64");
      const script = `<script nonce="${nonce}">(function(){var p=document.getElementById("m"),q=new URLSearchParams(location.search);var body={state:q.get("state")||""};if(q.get("code"))body.code=q.get("code");if(q.get("error"))body.error=q.get("error");try{history.replaceState(null,"",location.pathname);}catch(e){}var home=${JSON.stringify(app.mountPath)};function back(to,reason){location.replace((to||home)+(reason?"#github=failed:"+reason:""));}if(!body.state){back(home,"expired");return;}fetch(${JSON.stringify(finish)},{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","X-Teleclaude":"1"},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(b){if(r.ok&&b&&b.return){back(b.return);}else if(r.status===401){p.textContent="The app's session ended. Open the app again from Telegram and sign in to GitHub once more.";}else{back(b&&b.return,(b&&b.reason)||"github");}});}).catch(function(){p.textContent="Signing in failed; go back to the app and try again.";});})();</script>`;
      const body = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="referrer" content="no-referrer"><title>${escapeHtml(app.title)}</title><p id="m" style="font:16px system-ui;margin:2em">Signing in to GitHub\u2026</p>${script}`;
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
      const text2 = /* @__PURE__ */ __name((field) => typeof field === "string" && /^[A-Za-z0-9._~-]{1,512}$/.test(field) ? field : void 0, "text");
      const state = text2(value2.state);
      if (state === void 0) {
        return { status: 400, json: { reason: "expired" } };
      }
      const code = text2(value2.code);
      const refused = value2.error === void 0 ? void 0 : text2(value2.error) ?? "error";
      const outcome = await users.finish({
        state,
        ...code !== void 0 && { code },
        ...refused !== void 0 && { error: refused },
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
function failure(status, code, message, headers = {}) {
  return { status, json: { error: { code, message } }, headers };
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
function escapeHtml(text2) {
  return text2.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char
  );
}
__name(escapeHtml, "escapeHtml");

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
    const id = randomBytes2(8).toString("base64url");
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
  async notify(notify, text2) {
    try {
      await this.#deps.apps.notify(notify, text2);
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
import { homedir } from "node:os";
import path from "node:path";
function parseGithubSection(section, place) {
  const value2 = section ?? {};
  const access = value2.access === void 0 ? void 0 : parseGithubAccess(value2.access, value2.accessAt ?? place.where, absolutePath);
  const watches = (value2.watch?.repos ?? []).flatMap((entry) => [
    entry,
    ...Object.values(entry.byEvent ?? {})
  ]);
  for (const repoWatch of watches) {
    if (repoWatch.approveButton === void 0) {
      continue;
    }
    const at = `watch.github.repos.${repoWatch.repo}.approve-button`;
    if (access?.userAuth?.actions.includes("approve") !== true) {
      throw new Error(
        `${at}: Approve buttons need extensions.github.user-auth with actions: [approve] in the bot's config`
      );
    }
    if (!access.repos.includes(repoWatch.repo)) {
      throw new Error(`${at}: the bot's extensions.github.repos doesn't list ${repoWatch.repo}`);
    }
  }
  return {
    ...value2.watch !== void 0 && { watch: value2.watch },
    ...value2.webhook !== void 0 && { webhook: value2.webhook },
    ...access !== void 0 && { access },
    apps: access?.apps ?? []
  };
}
__name(parseGithubSection, "parseGithubSection");
function absolutePath(file, where) {
  const expanded = file === "~" || file.startsWith("~/") ? path.join(homedir(), file.slice(1)) : file;
  if (!path.isAbsolute(expanded)) {
    throw new Error(`${where}: paths must be absolute or start with ~/`);
  }
  return path.resolve(expanded);
}
__name(absolutePath, "absolutePath");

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
    await this.#emit(event);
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
  #forgetOthers(repos) {
    const keep = new Set(repos);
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
          await this.#emit(event);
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
  const repos = /* @__PURE__ */ new Set();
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
      repos.add(cursor.target);
    }
  }
  const items = /* @__PURE__ */ new Map();
  for (const row of rows(handoff.items)) {
    const list = items.get(row.target) ?? [];
    list.push([row.item, [row.state, row.updated_at]]);
    items.set(row.target, list);
  }
  for (const [target, list] of items) {
    const key = `items:${target}`;
    if (storage.get(key) === void 0) {
      const newest = list.sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_WATCH_ITEMS);
      storage.set(key, Object.fromEntries(newest));
      repos.add(target);
    }
  }
  counts.repos = repos.size;
  return counts;
}
__name(importHandoff, "importHandoff");
function value(row, column) {
  const found = row[column];
  return typeof found === "string" || typeof found === "number" ? found : null;
}
__name(value, "value");

// extensions/github/proxy.ts
import { execFile as execFile2 } from "node:child_process";
import { readFile } from "node:fs/promises";

// src/shared/config.ts
var import_yaml = __toESM(require_dist(), 1);
import { inspect } from "node:util";

// src/shared/routes.ts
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

// src/shared/apps.ts
var MODEL_ROUTE_TYPES = ["triage", "delegate", "agent"];
var DEFAULT_MAX_APP_BYTES = 20 * 1024 * 1024;
var DAY_MS = 24 * 60 * 60 * 1e3;
var DEFAULT_UNUSED_AFTER_MS = 7 * DAY_MS;
var DEFAULT_STORAGE_BYTES = 5 * 1024 * 1024;
var DEFAULT_MAX_VALUE = 4 * 1024;
var MAX_MAX_VALUE = 64 * 1024;
var DEFAULT_ROUTE_BODY = 64 * 1024;
var MAX_ROUTE_BODY = 1024 * 1024;
var MAX_ANSWER_BYTES = 256 * 1024;
var ASYNC_ANSWER_TTL_MS = 10 * 60 * 1e3;
var EVENT_BUFFER_TTL_MS = 10 * 60 * 1e3;
var EVENT_BUFFER_BYTES = 4 * 1024 * 1024;
var MAX_PUSH_BYTES = 64 * 1024;
var TICKET_TTL_MS = 10 * 60 * 1e3;
var SESSION_MAX_MS = 7 * DAY_MS;
var BEARER_TTL_MS = 15 * 60 * 1e3;
var CORE_HANDLER_TYPES = [
  "static-json",
  "storage",
  "extension",
  ...MODEL_ROUTE_TYPES
];

// src/shared/code-commands.ts
var MAX_CODE_TIMEOUT_MS = 10 * 6e4;
var DEFAULT_CODE_STORAGE_BYTES = 5 * 1024 * 1024;
var MAX_CODE_STORAGE_BYTES = 100 * 1024 * 1024;
var OWNER_NOTICE_WINDOW_MS = 60 * 60 * 1e3;
var MAX_WIRE_LINE = 1024 * 1024;
var CODE_STORAGE_MAX_VALUE = 256 * 1024;
var PUSH_ANSWER_TTL_MS = 10 * 6e4;
var MAX_PUSH_DATA = 32 * 1024;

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

// src/shared/share.ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";
var run = promisify(execFile);

// src/shared/webhooks.ts
var GITHUB_WEBHOOK_PATH = "/webhooks/github";
var MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;

// src/shared/welcome.ts
var MAX_WELCOME_RETENTION_MS = 48 * 60 * 60 * 1e3;

// src/shared/config.ts
var DAY_MS2 = 24 * 60 * 60 * 1e3;
var DEFAULT_STALE_AFTER_MS = 10 * 60 * 1e3;
var DEFAULT_RETENTION_MS = 7 * DAY_MS2;
var DURATION_UNITS = {
  h: 60 * 60 * 1e3,
  d: DAY_MS2,
  w: 7 * DAY_MS2,
  m: 30 * DAY_MS2,
  // months, approximated as 30 days
  y: 365 * DAY_MS2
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
var DEFAULT_STATUS_MESSAGE = {
  enabled: true,
  pin: true,
  disconnectedAfterMs: 10 * 60 * 1e3
};
var DEFAULT_ALERTS = {
  kinds: { polling: true, "telegram-errors": true, transcription: true, store: true },
  cooldownMs: 30 * 60 * 1e3
};
var DEFAULT_PERMISSION_RELAY_TIMEOUT_MS = 10 * 60 * 1e3;
var DEFAULT_USAGE_RETENTION_MS = 365 * DAY_MS2;
var DEFAULT_TELEMETRY = {
  logLevel: "info",
  includeNames: false,
  logMaxBytes: 5 * 1024 * 1024,
  logFiles: 3,
  metrics: true,
  metricsIntervalMs: 3e4,
  traces: false
};
var DEFAULT_TRANSCRIBE_MAX_DURATION_MS = 10 * 60 * 1e3;
var DEFAULT_TRANSCRIBE_TIMEOUT_MS = 5 * 60 * 1e3;
var MAX_PHOTO_BYTES = 10 * 1024 * 1024;
var DEFAULT_FACTS = {
  everyMs: 5 * 60 * 1e3,
  dirSizeEveryMs: 30 * 60 * 1e3,
  dirSizeBudgetMs: 60 * 1e3,
  budgetEveryMs: 15 * 60 * 1e3
};
var SHORT_UNITS = { s: 1e3, m: 60 * 1e3, h: 60 * 60 * 1e3 };
var DMS_LEVEL_KEYS = [...ROUTE_SPEC_KEYS, "response", "photo"];
var BOOST_THANKS_KEYS = ["text", "format", "visibility", "topic", ...ROUTE_SPEC_KEYS];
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
var GUARD_ANSWER_KEYS = ["decision", "sources", ...ROUTE_SPEC_KEYS];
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
var EVENT_ROUTE_KEYS = REPO_WATCH_KEYS.filter((key) => key !== "source" && key !== "events");
var DEFAULT_WRAPPER_STALL = {
  model: 2 * 6e4,
  tool: 10 * 6e4,
  quick: 2 * 6e4,
  background: 30 * 6e4
};

// extensions/github/proxy.ts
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
    if (config === void 0) {
      return fail(503, "unavailable", "the bot has no GitHub token configured");
    }
    if (!this.allows(repo)) {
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
        raw = await (this.#deps.readFile ?? ((file) => readFile(file, "utf8")))(source.path);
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
  #log(event, text2, repo, path3, status) {
    this.#deps.log?.(event, text2, { repo, path: path3, ...status !== void 0 && { status } });
  }
};
function fail(status, code, message, headers = {}) {
  return { status, code, message, headers: rateHeaders(headers) };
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
import { readFile as readFile2, stat } from "node:fs/promises";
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
  constructor(deps) {
    this.#deps = deps;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
  }
  /** Whether sessions get App tokens (else the bot's own, when it has one). */
  get usesApps() {
    return this.#deps.apps.length > 0;
  }
  /** A status line: whom the sessions act as on GitHub. */
  describe() {
    if (this.usesApps) {
      const names = this.#deps.apps.map((app) => app.name).join(", ");
      const line = `sessions get GitHub App installation tokens (github_token, teleclaude git-credential) and act as the App on GitHub: ${names}`;
      const uncovered = this.#deps.repos.filter((repo) => this.#uncovered.has(repo));
      if (uncovered.length === 0) {
        return line;
      }
      return `${line}; no App is installed on ${uncovered.join(", ")}: ${this.#deps.ownToken === void 0 ? "sessions get no token there (install the App)" : `sessions get ${configuredToken(this.#deps.ownSource)} there`}`;
    }
    return `sessions get ${configuredToken(this.#deps.ownSource)} as it is (github_token, teleclaude git-credential): they act on GitHub as whoever it belongs to`;
  }
  /** The configured token, as a session's answer carries it. */
  #configured() {
    return {
      kind: "configured",
      ...this.#deps.ownSource !== void 0 && { source: this.#deps.ownSource }
    };
  }
  /**
   * A token for `repo` (owner/name; needed with Apps), from `app` when named.
   * Throws a TokenRefusal saying why there is none.
   */
  async token(repo, app) {
    if (repo !== void 0 && !GITHUB_REPO.test(repo)) {
      throw new TokenRefusal(`${JSON.stringify(repo)} is not owner/name`);
    }
    if (repo !== void 0 && !this.#deps.repos.includes(repo.toLowerCase())) {
      throw new TokenRefusal(
        `${repo.toLowerCase()} isn't configured for this bot (its extensions.github.repos${this.#deps.repos.length === 0 ? " lists none" : `: ${this.#deps.repos.join(", ")}`})`
      );
    }
    const apps = this.#deps.apps;
    if (apps.length === 0) {
      if (app !== void 0) {
        throw new TokenRefusal(
          `this bot has no GitHub App: sessions get ${configuredToken(this.#deps.ownSource)} (leave app out)`
        );
      }
      const own2 = await this.#deps.ownToken?.();
      if (own2 === void 0) {
        throw new TokenRefusal("the bot's GitHub token couldn't be read (see its status)");
      }
      return { token: own2, as: this.#configured() };
    }
    if (repo === void 0) {
      throw new TokenRefusal(
        "name the repository (owner/name): the bot's GitHub Apps are installed per repository"
      );
    }
    const lower = repo.toLowerCase();
    const candidates = app === void 0 ? apps : apps.filter((candidate) => candidate.name === app);
    if (candidates.length === 0) {
      throw new TokenRefusal(
        `this bot has no GitHub App ${app} (its Apps: ${apps.map((a) => a.name).join(", ")})`
      );
    }
    for (const candidate of candidates) {
      const installation = await this.#installation(candidate, lower);
      if (installation !== void 0) {
        if (app === void 0) {
          this.#uncovered.delete(lower);
        }
        return this.#mint(candidate, installation, lower);
      }
    }
    const names = candidates.map((a) => a.name).join(", ");
    const notInstalled = `${candidates.length === 1 ? `the GitHub App ${names} isn't` : `none of the bot's GitHub Apps (${names}) is`} installed on ${lower}`;
    if (app !== void 0) {
      throw new TokenRefusal(`${notInstalled}: install it there`);
    }
    this.#uncovered.add(lower);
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
        for (const app of this.#deps.apps) {
          if (await this.#installation(app, repo) !== void 0) {
            covered = true;
            break;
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
  /** Where `app` is installed for `repo`; undefined where it isn't. */
  async #installation(app, repo) {
    const key = `${app.name} ${repo}`;
    const known = this.#installations.get(key);
    if (known !== void 0 && this.#now() - known.at < INSTALLATION_MS) {
      return known;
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
  async #call(app, path3, method, repo, body) {
    const jwt = appJwt(app.appId, await this.#key(app), this.#now());
    let response;
    try {
      response = await this.#fetch(new URL(path3, GITHUB_API2), {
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
    const known = this.#keys.get(app.keyFile);
    if (known !== void 0) {
      return known;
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
    info = await stat(file);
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
    return createPrivateKey(await readFile2(file));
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
    ...token.note === void 0 ? [] : [`Note: ${token.note}`],
    token.token.reveal(),
    "",
    "Use it as GH_TOKEN for gh, or let git get it itself with `teleclaude git-credential` (the teleclaude:extensions skill says how). Keep it out of files, commits, logs and messages."
  ].join("\n");
}
__name(describeToken, "describeToken");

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
    if (columns.length > 0 && !columns.some((column) => column.name === "github_app")) {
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
  createHash,
  randomBytes as randomBytes3,
  timingSafeEqual
} from "node:crypto";
import { mkdir, readFile as readFile3, writeFile } from "node:fs/promises";
import path2 from "node:path";
var GITHUB_WEB = "https://github.com";
var GITHUB_API3 = "https://api.github.com";
var SIGN_IN_TTL_MS = 10 * 60 * 1e3;
var REFRESH_AHEAD_MS = 5 * 60 * 1e3;
var CAN_WRITE_TTL_MS = 5 * 60 * 1e3;
var MAX_PENDING = 500;
var MAX_PENDING_PER_USER = 5;
var TIMEOUT_MS3 = 15e3;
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
    const state = randomBytes3(32).toString("base64url");
    const verifier = randomBytes3(32).toString("base64url");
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
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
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
    const access = this.#open(key, userId, current.accessToken);
    if (access === void 0) {
      return void 0;
    }
    const now = this.#now();
    if (current.accessExpiresAt === void 0 || current.accessExpiresAt - now > REFRESH_AHEAD_MS) {
      this.#deps.store.touch(userId, now);
      return access;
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
    const access = key === void 0 ? void 0 : this.#open(key, userId, row.accessToken);
    this.#deps.store.delete(userId);
    this.#forgetCanWrite(userId);
    const githubApp = this.#appOf(row);
    const secret = githubApp === void 0 ? void 0 : await this.#clientSecret(githubApp);
    let revoked = false;
    if (access !== void 0 && githubApp !== void 0 && secret !== void 0) {
      try {
        const response = await this.#fetch(
          new URL(`/applications/${encodeURIComponent(githubApp.clientId)}/grant`, GITHUB_API3),
          {
            method: "DELETE",
            redirect: "error",
            signal: AbortSignal.timeout(TIMEOUT_MS3),
            headers: {
              ...apiHeaders(),
              authorization: `Basic ${Buffer.from(`${githubApp.clientId}:${secret.reveal()}`).toString("base64")}`,
              "content-type": "application/json"
            },
            body: JSON.stringify({ access_token: access.reveal() })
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
    const now = this.#now();
    const recent = (this.#writes.get(input.userId) ?? []).filter(
      (at) => now - at < WRITE_LIMIT.windowMs
    );
    if (recent.length >= WRITE_LIMIT.count) {
      this.#writes.set(input.userId, recent);
      const oldest = recent[0] ?? now;
      return {
        ok: false,
        reason: "rate_limited",
        retryAfter: Math.max(1, Math.ceil((oldest + WRITE_LIMIT.windowMs - now) / 1e3))
      };
    }
    const token = await this.token(input.userId);
    const row = this.#deps.store.get(input.userId);
    if (token === void 0 || row === void 0) {
      return { ok: false, reason: row?.state === "expired" ? "expired" : "not_signed_in" };
    }
    recent.push(now);
    this.#writes.set(input.userId, recent);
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
        signal: AbortSignal.timeout(TIMEOUT_MS3),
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
    const url = typeof pull.html_url === "string" && pull.html_url.startsWith("https://github.com/") ? pull.html_url : void 0;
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
        signal: AbortSignal.timeout(TIMEOUT_MS3),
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
  #expire(userId, text2) {
    this.#deps.store.setState(userId, "expired");
    this.#forgetCanWrite(userId);
    this.#log("info", "github.signin.expired", text2, { user: userId });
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
          signal: AbortSignal.timeout(TIMEOUT_MS3),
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
        signal: AbortSignal.timeout(TIMEOUT_MS3),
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
    const access = body?.access_token;
    if (response.status !== 200 || typeof access !== "string" || access === "" || /\s/.test(access)) {
      const code = typeof body?.error === "string" ? body.error : `status ${response.status}`;
      this.#log("warn", "github.token.refused", `GitHub refused the ${kind} exchange`, {
        error: code.slice(0, 64)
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
        accessToken: new Secret(access),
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
        signal: AbortSignal.timeout(TIMEOUT_MS3),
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
    const opened = open(key, userId, sealed);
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
      const raw = (await (this.#deps.readFile ?? readFile3)(app.clientSecretFile)).toString("utf8").trim();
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
    const read = this.#deps.readFile ?? readFile3;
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
    const key = randomBytes3(KEY_BYTES);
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
  #log(level, event, text2, attributes) {
    this.#deps.log?.(level, event, text2, attributes);
  }
};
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
  return left.length === right.length && timingSafeEqual(left, right);
}
__name(sameText, "sameText");
function seal(key, userId, value2) {
  const nonce = randomBytes3(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(`github-user:${userId}`));
  const data = Buffer.concat([cipher.update(value2.reveal(), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString("base64url");
}
__name(seal, "seal");
function open(key, userId, sealed) {
  try {
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length < 29) {
      return void 0;
    }
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(`github-user:${userId}`));
    decipher.setAuthTag(raw.subarray(12, 28));
    const text2 = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString(
      "utf8"
    );
    return new Secret(text2);
  } catch {
    return void 0;
  }
}
__name(open, "open");
async function createKeyFile(file, key) {
  await mkdir(path2.dirname(file), { recursive: true, mode: 448 });
  await writeFile(file, key, { mode: 384, flag: "wx" });
}
__name(createKeyFile, "createKeyFile");

// extensions/github/webhook.ts
import { createHmac, timingSafeEqual as timingSafeEqual2 } from "node:crypto";
import { readFile as readFile4, stat as stat2 } from "node:fs/promises";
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
  constructor(deps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }
  /**
   * The secret: inline, or read from `secret-file`, which must be a file only
   * its owner can read. Its contents never reach a log or status.
   */
  async loadSecret() {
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
      const info = await stat2(file);
      if (!info.isFile()) {
        throw new Error("it is not a file");
      }
      if ((info.mode & 63) !== 0) {
        throw new Error("group or others can read it; chmod 600 it");
      }
      const value2 = (await readFile4(file, "utf8")).trim();
      if (value2.length < 16) {
        throw new Error("it holds no secret of at least 16 characters");
      }
      this.#secret = new Secret(value2);
    } catch (error) {
      const reason = error.code === "ENOENT" ? "it does not exist" : error.message;
      this.#secretError = `secret-file ${file} refused: ${reason}`;
      this.#deps.log.warn(
        "webhook.secret_refused",
        "the webhook secret file can't be used: GitHub deliveries are refused",
        { file, reason }
      );
    }
  }
  /** The endpoint on the bot's listener. */
  endpoint() {
    return {
      path: GITHUB_WEBHOOK_PATH,
      methods: ["POST"],
      handle: /* @__PURE__ */ __name(async (request) => this.#handle(request), "handle")
    };
  }
  /** One part of the webhooks status line. */
  describe() {
    const parts = [];
    if (this.#secretError !== void 0) {
      parts.push(`${this.#secretError}, deliveries refused`);
    } else if (this.#secret === void 0) {
      parts.push("no GitHub secret, deliveries refused");
    } else if (this.#lastDeliveryAt !== void 0) {
      const minutes = Math.max(0, Math.round((this.#now() - this.#lastDeliveryAt) / 6e4));
      parts.push(`last GitHub delivery ${minutes} min ago`);
    } else {
      parts.push("no GitHub delivery yet");
    }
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
    const secret = this.#secret;
    if (secret === void 0) {
      if (!this.#warnedNoSecret) {
        this.#warnedNoSecret = true;
        log.warn(
          "webhook.no_secret",
          "a GitHub delivery came, but there is no usable webhook secret: refused"
        );
      }
      return text(403, "not configured");
    }
    const type = request.headers["content-type"] ?? "";
    if (!/^application\/json\b/i.test(type)) {
      return text(415, "application/json only");
    }
    if (!signatureMatches(secret.reveal(), request.body, request.headers["x-hub-signature-256"])) {
      this.#refused += 1;
      log.warn("webhook.bad_signature", "a GitHub delivery's signature does not match: refused", {
        refused: this.#refused
      });
      return text(401, "bad signature");
    }
    const event = request.headers["x-github-event"] ?? "";
    const delivery = request.headers["x-github-delivery"];
    if (delivery !== void 0 && this.#seen.has(delivery)) {
      return text(200, "already delivered");
    }
    if (delivery !== void 0) {
      this.#remember(delivery);
    }
    this.#lastDeliveryAt = this.#now();
    if (event === "ping") {
      log.info("webhook.ping", "GitHub pinged the webhook");
      return text(200, "pong");
    }
    if (!GITHUB_WEBHOOK_EVENTS.includes(event)) {
      this.#ignore(event);
      return { status: 204 };
    }
    let payload;
    try {
      payload = JSON.parse(request.body.toString("utf8"));
    } catch {
      return text(400, "unreadable JSON");
    }
    this.#accepted += 1;
    return {
      ...text(202, "accepted"),
      after: /* @__PURE__ */ __name(async () => {
        log.info("webhook.received", "a GitHub delivery came", { event });
        await this.#deps.onDelivery(event, payload);
      }, "after")
    };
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
function text(status, body) {
  return { status, body: `${body}
`, contentType: "text/plain; charset=utf-8" };
}
__name(text, "text");
function signatureMatches(secret, body, header) {
  if (header === void 0 || !header.startsWith("sha256=")) {
    return false;
  }
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(header.slice("sha256=".length), "hex");
  return given.length === expected.length && timingSafeEqual2(given, expected);
}
__name(signatureMatches, "signatureMatches");

// extensions/github/index.ts
var SWEEP_MS = 10 * 6e4;
function githubExtension(options = {}, handle = {}) {
  let watch;
  let usersDb;
  let sweep;
  return defineExtension({
    name: "github",
    description: "GitHub repository watches and webhooks, Mini App routes, sign-ins and Approve buttons.",
    parseConfig: parseGithubSection,
    activate: /* @__PURE__ */ __name(async (sdk) => {
      const config = sdk.config;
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
      const access = config.access;
      const logAt = /* @__PURE__ */ __name((event, text2, attributes) => {
        if (event.endsWith(".failed")) {
          sdk.log.warn(event, text2, attributes);
        } else {
          sdk.log.debug(event, text2, attributes);
        }
      }, "logAt");
      let tokens;
      const proxy = access === void 0 ? void 0 : new GithubProxy({
        config: access,
        ...options.fetch !== void 0 && { fetch: options.fetch },
        ...options.env !== void 0 && { env: options.env },
        log: logAt,
        appToken: /* @__PURE__ */ __name(async (repo) => (await tokens?.token(repo))?.token, "appToken")
      });
      if (proxy !== void 0) {
        tokens = new SessionTokens({
          apps: config.apps,
          repos: access?.repos ?? [],
          ownToken: /* @__PURE__ */ __name(() => proxy.ownToken(), "ownToken"),
          ...access?.token !== void 0 && { ownSource: configuredSource(access.token) },
          ...options.fetch !== void 0 && { fetch: options.fetch },
          ...options.now !== void 0 && { now: options.now },
          ...options.readKey !== void 0 && { readKey: options.readKey },
          log: logAt
        });
        handle.tokens = tokens;
        registerTokenTool(sdk, tokens);
        void tokens.checkCoverage();
      }
      let users;
      if (access?.userAuth !== void 0) {
        users = new GithubUsers({
          config: access.userAuth,
          store: new GithubUserStore(openUsers()),
          ...options.fetch !== void 0 && { fetch: options.fetch },
          ...options.now !== void 0 && { now: options.now },
          ...options.readFile !== void 0 && { readFile: options.readFile },
          log: /* @__PURE__ */ __name((level, event, text2, attributes) => sdk.log[level](event, text2, attributes), "log")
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
        warn: /* @__PURE__ */ __name((event, text2, attributes) => sdk.log.warn(event, text2, attributes), "warn")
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
      sdk.apps.pages.register(callbackPage());
      sdk.apps.pages.register(finishPage(routeDeps));
      const approveRows = /* @__PURE__ */ __name(async (target, link) => {
        const sha = await approve.head(target);
        const id = approve.remember({ ...target, sha });
        const open2 = link ? sdk.apps.directLink(target.app, `pr-${target.pr}`) : void 0;
        return [
          [sdk.buttons.callback(`\u2705 Approve #${target.pr}`, `a:${id}`)],
          ...open2 === void 0 ? [] : [[sdk.buttons.url("Open in app", open2)]]
        ];
      }, "approveRows");
      sdk.buttons.onPress(async (press) => {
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
            const open2 = sdk.apps.directLink(target.app, `pr-${target.pr}`);
            return open2 === void 0 ? void 0 : [[sdk.buttons.url("Open in app", open2)]];
          }
        }, "buttons")
      });
      const webhook = new GithubWebhook({
        config: config.webhook,
        log: sdk.log,
        onDelivery: /* @__PURE__ */ __name((event, payload) => github.handleWebhook(event, payload), "onDelivery"),
        ...options.now !== void 0 && { now: options.now }
      });
      handle.webhook = webhook;
      await webhook.loadSecret();
      sdk.endpoints.register(webhook.endpoint());
      sdk.status(() => ({
        ok: true,
        lines: [
          ...config.webhook !== void 0 ? [webhook.describe()] : [],
          ...github.describe(),
          ...tokens !== void 0 ? [tokens.describe()] : []
        ]
      }));
      watch.start();
    }, "activate"),
    deactivate: /* @__PURE__ */ __name(() => {
      watch?.stop();
      if (sweep !== void 0) {
        clearInterval(sweep);
      }
      usersDb?.close();
    }, "deactivate")
  });
}
__name(githubExtension, "githubExtension");
var TOKEN_SKILL = [
  "`github_token` gives you a GitHub token, so you can push and open pull requests without keys of your own: an installation token of one of the bot's GitHub Apps (you then act as that App's bot), or, on a bot without Apps, the bot's configured token (token-env, token-file or token-command; whose it is depends on what the owner configured). With Apps, name the repository (`repo: owner/name`) and the App you act as (`app: <name>`, one of the bot's Apps): choosing the App is yours. Naming none, you get the first of the bot's Apps installed on the repository. `teleclaude git-credential` and `teleclaude github-token` take `--app=<name>` the same way. Use the token as `GH_TOKEN` for one command (`GH_TOKEN=<token> gh pr create ...`); never write it into files, commits, logs or messages.",
  "For git, let it ask teleclaude itself, once per clone (the session must stay attached to the bot):",
  "```sh\ngit config credential.https://github.com.helper '!teleclaude git-credential --bot=<bot>'\ngit config credential.https://github.com.useHttpPath true\n```",
  'and for gh, `GH_TOKEN="$(teleclaude github-token --bot=<bot> --repo=owner/name)" gh ...`. Without `teleclaude` on PATH, the plugin\'s `bin/teleclaude` works the same.'
].join("\n\n");
function registerTokenTool(sdk, tokens) {
  sdk.tools.register({
    name: "token",
    description: "A GitHub token for this session, to push and open pull requests without keys of its own: an installation token of one of the bot's GitHub Apps for the repository (then it acts as that App's bot), or, on a bot without Apps, the bot's configured token (token-env, token-file or token-command). Name the App with `app`; naming none gives the first of the bot's Apps installed on the repository.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "owner/name: the repository (needed when the bot uses a GitHub App)."
        },
        app: {
          type: "string",
          description: "The name of the bot's GitHub App to act as. Without it, the first of the bot's Apps installed on the repository."
        }
      }
    },
    handle: /* @__PURE__ */ __name(async (input) => {
      const asked = parseTokenInput(input);
      if (typeof asked === "string") {
        return { text: asked, error: true };
      }
      let token;
      try {
        token = await tokens.token(asked.repo, asked.app);
      } catch (error) {
        if (error instanceof TokenRefusal) {
          return { text: error.message, error: true };
        }
        throw error;
      }
      sdk.log.info("session_token.given", "a session got a GitHub token", {
        kind: token.as.kind,
        ...token.as.kind === "app" && { app: token.as.app },
        ...asked.repo !== void 0 && { repo: asked.repo.toLowerCase() }
      });
      return {
        text: describeToken(token, asked.repo?.toLowerCase()),
        data: {
          token: token.token.reveal(),
          ...token.expiresAt !== void 0 && { expiresAt: token.expiresAt },
          as: token.as.kind === "app" ? { app: token.as.app } : { configured: token.as.source ?? "token" },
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
  const known = ["chat_id", "thread_id", "text", "format", "repo", "pr", "app", "link"];
  const unknown = Object.keys(value2).filter((key) => !known.includes(key));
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
  parseTokenInput
};
//# sourceMappingURL=github.mjs.map
