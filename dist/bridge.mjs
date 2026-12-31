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
    function visit_(key, node, visitor, path11) {
      const ctrl = callVisitor(key, node, visitor, path11);
      if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
        replaceNode(key, path11, ctrl);
        return visit_(key, ctrl, visitor, path11);
      }
      if (typeof ctrl !== "symbol") {
        if (identity.isCollection(node)) {
          path11 = Object.freeze(path11.concat(node));
          for (let i = 0; i < node.items.length; ++i) {
            const ci = visit_(i, node.items[i], visitor, path11);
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
          path11 = Object.freeze(path11.concat(node));
          const ck = visit_("key", node.key, visitor, path11);
          if (ck === BREAK)
            return BREAK;
          else if (ck === REMOVE)
            node.key = null;
          const cv = visit_("value", node.value, visitor, path11);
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
    async function visitAsync_(key, node, visitor, path11) {
      const ctrl = await callVisitor(key, node, visitor, path11);
      if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
        replaceNode(key, path11, ctrl);
        return visitAsync_(key, ctrl, visitor, path11);
      }
      if (typeof ctrl !== "symbol") {
        if (identity.isCollection(node)) {
          path11 = Object.freeze(path11.concat(node));
          for (let i = 0; i < node.items.length; ++i) {
            const ci = await visitAsync_(i, node.items[i], visitor, path11);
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
          path11 = Object.freeze(path11.concat(node));
          const ck = await visitAsync_("key", node.key, visitor, path11);
          if (ck === BREAK)
            return BREAK;
          else if (ck === REMOVE)
            node.key = null;
          const cv = await visitAsync_("value", node.value, visitor, path11);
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
    function callVisitor(key, node, visitor, path11) {
      if (typeof visitor === "function")
        return visitor(key, node, path11);
      if (identity.isMap(node))
        return visitor.Map?.(key, node, path11);
      if (identity.isSeq(node))
        return visitor.Seq?.(key, node, path11);
      if (identity.isPair(node))
        return visitor.Pair?.(key, node, path11);
      if (identity.isScalar(node))
        return visitor.Scalar?.(key, node, path11);
      if (identity.isAlias(node))
        return visitor.Alias?.(key, node, path11);
      return void 0;
    }
    __name(callVisitor, "callVisitor");
    function replaceNode(key, path11, node) {
      const parent = path11[path11.length - 1];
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
          for (const { count: count2, res: res2 } of ctx.anchors.values())
            onAnchor(res2, count2);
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
        let count2 = 0;
        for (const item of node.items) {
          const c = getAliasCount(doc, item, anchors2);
          if (c > count2)
            count2 = c;
        }
        return count2;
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
    function collectionFromPath(schema, path11, value) {
      let v = value;
      for (let i = path11.length - 1; i >= 0; --i) {
        const k = path11[i];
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
    var isEmptyPath = /* @__PURE__ */ __name((path11) => path11 == null || typeof path11 === "object" && !!path11[Symbol.iterator]().next().done, "isEmptyPath");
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
      addIn(path11, value) {
        if (isEmptyPath(path11))
          this.add(value);
        else {
          const [key, ...rest] = path11;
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
      deleteIn(path11) {
        const [key, ...rest] = path11;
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
      getIn(path11, keepScalar) {
        const [key, ...rest] = path11;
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
      hasIn(path11) {
        const [key, ...rest] = path11;
        if (rest.length === 0)
          return this.has(key);
        const node = this.get(key, true);
        return identity.isCollection(node) ? node.hasIn(rest) : false;
      }
      /**
       * Sets a value in this collection. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       */
      setIn(path11, value) {
        const [key, ...rest] = path11;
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
      addIn(path11, value) {
        if (assertCollection(this.contents))
          this.contents.addIn(path11, value);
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
      deleteIn(path11) {
        if (Collection.isEmptyPath(path11)) {
          if (this.contents == null)
            return false;
          this.contents = null;
          return true;
        }
        return assertCollection(this.contents) ? this.contents.deleteIn(path11) : false;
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
      getIn(path11, keepScalar) {
        if (Collection.isEmptyPath(path11))
          return !keepScalar && identity.isScalar(this.contents) ? this.contents.value : this.contents;
        return identity.isCollection(this.contents) ? this.contents.getIn(path11, keepScalar) : void 0;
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
      hasIn(path11) {
        if (Collection.isEmptyPath(path11))
          return this.contents !== void 0;
        return identity.isCollection(this.contents) ? this.contents.hasIn(path11) : false;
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
      setIn(path11, value) {
        if (Collection.isEmptyPath(path11)) {
          this.contents = value;
        } else if (this.contents == null) {
          this.contents = Collection.collectionFromPath(this.schema, Array.from(path11), value);
        } else if (assertCollection(this.contents)) {
          this.contents.setIn(path11, value);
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
          for (const { count: count2, res: res2 } of ctx.anchors.values())
            onAnchor(res2, count2);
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
        let count2 = 1;
        const end = error.linePos[1];
        if (end?.line === line && end.col > col) {
          count2 = Math.max(1, Math.min(end.col - col, 80 - ci));
        }
        const pointer = " ".repeat(ci) + "^".repeat(count2);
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
    visit.itemAtPath = (cst, path11) => {
      let item = cst;
      for (const [field, index] of path11) {
        const tok = item?.[field];
        if (tok && "items" in tok) {
          item = tok.items[index];
        } else
          return void 0;
      }
      return item;
    };
    visit.parentCollection = (cst, path11) => {
      const parent = visit.itemAtPath(cst, path11.slice(0, -1));
      const field = path11[path11.length - 1][0];
      const coll = parent?.[field];
      if (coll && "items" in coll)
        return coll;
      throw new Error("Parent collection not found");
    };
    function _visit(path11, item, visitor) {
      let ctrl = visitor(item, path11);
      if (typeof ctrl === "symbol")
        return ctrl;
      for (const field of ["key", "value"]) {
        const token = item[field];
        if (token && "items" in token) {
          for (let i = 0; i < token.items.length; ++i) {
            const ci = _visit(Object.freeze(path11.concat([[field, i]])), token.items[i], visitor);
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
            ctrl = ctrl(item, path11);
        }
      }
      return typeof ctrl === "function" ? ctrl(item, path11) : ctrl;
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
    function parseDocument3(source, options = {}) {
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
    __name(parseDocument3, "parseDocument");
    function parse5(src, reviver, options) {
      let _reviver = void 0;
      if (typeof reviver === "function") {
        _reviver = reviver;
      } else if (options === void 0 && reviver && typeof reviver === "object") {
        options = reviver;
      }
      const doc = parseDocument3(src, options);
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
    exports.parseDocument = parseDocument3;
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

// src/bridge/main.ts
import { statSync as statSync3 } from "node:fs";
import { parseArgs } from "node:util";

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
var import_yaml4 = __toESM(require_dist(), 1);
import { readFileSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path3 from "node:path";
import { inspect } from "node:util";

// src/shared/code-commands.ts
import { constants as bufferConstants } from "node:buffer";
var ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
var MAX_ENV_NAMES = 32;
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
__name(parseRouteSession, "parseRouteSession");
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
function isDirectLink(value) {
  return value === DIRECT_LINK_MAIN || DIRECT_LINK_NAME.test(value);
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
__name(parseBytes, "parseBytes");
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
__name(parseAccess, "parseAccess");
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
function isCapability(value) {
  return CAPABILITIES.includes(value);
}
__name(isCapability, "isCapability");
var DEFAULT_PERMISSION_TIMEOUT_MS = 5 * 60 * 1e3;
var ENTRY_KEYS = ["people", "role", "sandbox", "person"];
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
__name(parseEntry, "parseEntry");

// src/shared/telemetry/traces.ts
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";

// src/shared/telemetry/otlp.ts
var SEVERITY = { debug: 5, info: 9, warn: 13, error: 17 };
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
__name(anyValue, "anyValue");
function keyValues(attributes) {
  return Object.entries(attributes).filter((entry) => entry[1] !== void 0).map(([key, value]) => ({ key, value: anyValue(value) }));
}
__name(keyValues, "keyValues");
var BY_SEVERITY = new Map(
  Object.entries(SEVERITY).map(([level, n]) => [n, level])
);

// src/shared/telemetry/traces.ts
var SPAN_KIND = { internal: 1, server: 2, client: 3, producer: 4, consumer: 5 };
var NOOP = {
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
var Tracer = class {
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
var RecordingSpan = class {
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
    const redact = this.options.redact ?? ((text4) => text4);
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
function nanos(ms) {
  return `${BigInt(Math.round(ms)) * 1000000n}`;
}
__name(nanos, "nanos");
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
__name(encodeSpanLine, "encodeSpanLine");
var TRACEPARENT = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
var TRACESTATE = /^[\x20-\x7e]{1,512}$/;
function traceContextOf(span) {
  if (!span.recording) {
    return void 0;
  }
  return {
    traceparent: `00-${span.traceId}-${span.spanId}-01`,
    ...span.traceState !== void 0 && { tracestate: span.traceState }
  };
}
__name(traceContextOf, "traceContextOf");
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
__name(parseTraceContext, "parseTraceContext");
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
__name(traceContextFields, "traceContextFields");

// src/shared/custody.ts
var PLAN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

// src/shared/envoy.ts
var import_yaml3 = __toESM(require_dist(), 1);

// src/shared/yaml-preserve.ts
var import_yaml2 = __toESM(require_dist(), 1);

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
var KEYS = ["chats", "senders", "kinds"];
function isMap3(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
__name(isMap3, "isMap");
function list(value, where, what) {
  if (value === void 0 || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${where} must be a list of ${what}`);
  }
  return value;
}
__name(list, "list");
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
__name(parseExclude, "parseExclude");

// src/shared/guard.ts
var GUARD_DECISIONS = ["approve", "decline", "queue"];
var GUARD_ROUTES = ["deterministic", "triage"];
var GUARD_SOURCE_KEYS = ["owner-invited", "link", "direct"];
var DEFAULT_GUARD_MAX_PER_MINUTE = 20;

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
      const open4 = stack.pop();
      if (open4 === void 0 || open4.name !== name2) {
        throw new FormatError(`</${name2}> does not close the open tag`);
      }
      if (open4.type === "") {
        continue;
      }
      if (!(open4.name === "code" && stack.at(-1)?.name === "pre" && open4.extra.language)) {
        out.add(open4.type, open4.start, open4.extra);
      } else {
        stack.at(-1).extra.language = open4.extra.language;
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
  const unclosed = stack.filter((open4) => open4.type !== "");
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
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    attributes[match[1].toLowerCase()] = decodeAll(value);
  }
  return attributes;
}
__name(parseAttributes, "parseAttributes");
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
__name(decodeRef, "decodeRef");
function decodeAll(value) {
  return value.replace(/&([#a-zA-Z0-9]+);/g, (whole, ref) => decodeRef(ref) ?? whole);
}
__name(decodeAll, "decodeAll");

// src/shared/inline.ts
var INLINE_APPS_OFFERS = ["open", "share", "both"];
var INLINE_ANY_TYPES = ["static", "command", "apps"];
var DEFAULT_INLINE_CACHE_MS = 3e4;
var MAX_INLINE_RESULTS = 50;
var MAX_INLINE_CACHE_MS = 36e5;
var INLINE_FEEDBACK_VALUES = [0, 1, 10, 100, 1e3];
var INLINE_KEYWORD = /^[a-z0-9_-]{1,32}$/;
var MAX_PLACEHOLDER = 256;
var MAX_TITLE = 256;
var MAX_MESSAGE = 4096;
var KEYS2 = [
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
__name(parseInlineConfig, "parseInlineConfig");
function checkInlineMenu(config, where) {
  if (typeof config.menu === "string" && !config.handlers.has(config.menu)) {
    throw new Error(
      `${where}.menu: ${config.menu} is not the keyword of a handler (menu must be true, false or a handler's keyword)`
    );
  }
}
__name(checkInlineMenu, "checkInlineMenu");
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
__name(parseResult, "parseResult");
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
__name(parseAccess2, "parseAccess");
function parseCache(value, where) {
  const match = typeof value === "string" ? /^\s*(\d+)\s*([sm])\s*$/i.exec(value) : null;
  const amount = Number(match?.[1]);
  const ms = amount * (match?.[2]?.toLowerCase() === "m" ? 6e4 : 1e3);
  if (match === null || !Number.isSafeInteger(amount) || ms > MAX_INLINE_CACHE_MS) {
    throw new Error(`${where} must be a duration such as 0s, 30s or 5m, at most 60m`);
  }
  return ms;
}
__name(parseCache, "parseCache");
function flag(value, where) {
  if (value === void 0) {
    return false;
  }
  if (typeof value !== "boolean") {
    throw new Error(`${where} must be true or false`);
  }
  return value;
}
__name(flag, "flag");
function text(value, where, max) {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    throw new Error(`${where} must be text of 1-${max} characters`);
  }
  return value;
}
__name(text, "text");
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
__name(linkUrl, "linkUrl");
function expectMap(value, where) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be a map`);
  }
  return value;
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

// src/shared/paths.ts
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
var MAX_SOCKET_PATH = 100;
function runtimeDir(env = process.env) {
  if (env.XDG_RUNTIME_DIR) {
    return path.join(env.XDG_RUNTIME_DIR, "teleclaude");
  }
  const uid = process.getuid?.() ?? "user";
  return path.join(tmpdir(), `teleclaude-${uid}`);
}
__name(runtimeDir, "runtimeDir");
function botPaths(bot, dir = runtimeDir()) {
  let socket = path.join(dir, `${bot}.sock`);
  if (Buffer.byteLength(socket) > MAX_SOCKET_PATH) {
    const digest = createHash("sha256").update(bot).digest("hex").slice(0, 16);
    socket = path.join(dir, `${digest}.sock`);
  }
  return {
    socket,
    lock: path.join(dir, `${bot}.lock`),
    log: path.join(dir, `${bot}.log`)
  };
}
__name(botPaths, "botPaths");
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
__name(ensureRuntimeDir, "ensureRuntimeDir");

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
function isMap4(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
__name(isMap4, "isMap");
function map(value, where, help) {
  if (!isMap4(value)) {
    help.fail(`${where} must be a mapping`);
  }
  return value;
}
__name(map, "map");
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
__name(known, "known");
function list2(value, where, help) {
  if (value === void 0 || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    help.fail(`${where} must be a list`);
  }
  return value;
}
__name(list2, "list");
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
__name(text2, "text");
function flag2(value, where, help) {
  if (value === void 0 || value === null) {
    return false;
  }
  if (typeof value !== "boolean") {
    help.fail(`${where} must be true or false`);
  }
  return value;
}
__name(flag2, "flag");
function repos(value, where, help) {
  return list2(value, where, help).map((item, index) => {
    const repo = text2(item, `${where}[${index}]`, help, REPO);
    if (repo === void 0) {
      help.fail(`${where}[${index}] must be a repository, owner/name`);
    }
    return repo;
  });
}
__name(repos, "repos");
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
__name(roles, "roles");
function chatId(value, where, help) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value === 0) {
    help.fail(`${where} must be a chat id (a group's is negative)`);
  }
  return value;
}
__name(chatId, "chatId");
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
__name(parseModels, "parseModels");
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
__name(parseDigest, "parseDigest");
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
__name(parseApps, "parseApps");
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
__name(parseProfile, "parseProfile");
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
__name(parseCreator, "parseCreator");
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
  const value = named >= 0 ? named + field.min : /^\d{1,2}$/.test(text4) ? Number(text4) : Number.NaN;
  if (!(value >= field.min && value <= field.max)) {
    throw new ScheduleError(
      `the ${field.name} field takes ${field.min} to ${field.max}, not "${text4}"`
    );
  }
  return value;
}
__name(numberOf, "numberOf");
function parseField(text4, field) {
  const values2 = /* @__PURE__ */ new Set();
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
    for (let value = from; value <= to; value += every) {
      values2.add(value);
    }
  }
  return values2;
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
function parseFilter(value, where) {
  const parts = [];
  const add = /* @__PURE__ */ __name((text4, at) => {
    if (typeof text4 !== "string") {
      throw new Error(`${at} must be conditions such as os=darwin or capability=xcode`);
    }
    parts.push(...text4.split(","));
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
    const values2 = part.slice(equals + 1).split("|").map((item) => item.trim().toLowerCase());
    for (const item of values2) {
      if (!VALUE.test(item)) {
        throw new Error(
          `${where}: "${part}" needs a value after = (no spaces; alternatives separated by |)`
        );
      }
    }
    conditions.push({ key, values: [...new Set(values2)] });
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
import { lstat as lstat2, open, rm } from "node:fs/promises";
import path2 from "node:path";
import { promisify } from "node:util";
var run = promisify(execFile);
var SHARE_ENTRY = /^[A-Za-z0-9_*][A-Za-z0-9_.*-]{0,63}(?:@[A-Za-z0-9*][A-Za-z0-9.*-]{0,252})?$/;
function globMatches(pattern, value, flags = "") {
  const source = pattern.split("*").map((part) => part.replace(/[.\-\\^$+?()[\]{}|]/g, "\\$&")).join(".*");
  return new RegExp(`^${source}$`, flags).test(value);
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
function thisHostName(name) {
  const host = name.replace(/[^A-Za-z0-9.-]/g, "-").replace(/^[.-]+/, "").slice(0, 253);
  return host || "localhost";
}
__name(thisHostName, "thisHostName");
var DEFAULT_RELAY_COMMAND = "~/.local/bin/teleclaude";
var SSH_DESTINATION = /^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9_][A-Za-z0-9_.:-]*$/;
function relayCommand(ssh, bot, sandbox) {
  return `${ssh.command} relay ${bot}${sandbox === void 0 ? "" : ` --sandbox ${sandbox}`}`;
}
__name(relayCommand, "relayCommand");
function sshArgs(ssh, bot, sandbox) {
  return [
    "-T",
    "-o",
    "BatchMode=yes",
    "-o",
    "ServerAliveInterval=30",
    ssh.destination,
    relayCommand(ssh, bot, sandbox)
  ];
}
__name(sshArgs, "sshArgs");
function proofPath(socket, nonce) {
  return path2.join(path2.dirname(socket), `.proof-${nonce}`);
}
__name(proofPath, "proofPath");
async function writeProof(socket, nonce) {
  if (!/^[0-9a-f]{32}$/.test(nonce)) {
    throw new Error("the switchboard sent an invalid challenge");
  }
  const file = proofPath(socket, nonce);
  const handle = await open(file, "wx", 384);
  await handle.close();
  return file;
}
__name(writeProof, "writeProof");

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

// src/shared/topic-watch.ts
var TOPIC_EVENTS = ["message", "topic-closed", "topic-reopened", "topic-renamed"];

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

// src/shared/webhooks.ts
var LOOPBACK_HOSTS = ["127.0.0.1", "::1", "localhost"];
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
function isMap5(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
__name(isMap5, "isMap");
var noInstructionFiles = /* @__PURE__ */ __name((_value, where) => {
  throw new WidgetError(`${where}: instruction files need a config file to resolve them against`);
}, "noInstructionFiles");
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
__name(parseLazyBackfill, "parseLazyBackfill");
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
  includeUserIds: false,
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
    const bytes = Number(match[1]) * factor;
    if (bytes >= 64 * 1024) {
      return bytes;
    }
  }
  throw new ConfigError(`${where} must be a size of at least 64KiB, such as 5MiB`);
}
__name(parseSize, "parseSize");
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
  const out = { ...base };
  if (map2.dir !== void 0) {
    if (typeof map2.dir !== "string" || map2.dir.trim() === "") {
      throw new ConfigError(`${where}.dir must be a folder path`);
    }
    const dir = expandHome(map2.dir.trim());
    if (!path3.isAbsolute(dir)) {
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
function parseConfirm(value, where) {
  if (typeof value !== "string" || !CONFIRM_POLICIES.includes(value)) {
    throw new ConfigError(`${where} must be one of ${CONFIRM_POLICIES.join(", ")}`);
  }
  return value;
}
__name(parseConfirm, "parseConfirm");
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
__name(parseDmTopics, "parseDmTopics");
var DEFAULT_TRANSCRIBE_VENV = "~/.local/share/teleclaude/whisper";
var DEFAULT_TRANSCRIBE_MODEL = "large-v3-turbo";
var DEFAULT_TRANSCRIBE_MAX_DURATION_MS = 10 * 60 * 1e3;
var DEFAULT_TRANSCRIBE_TIMEOUT_MS = 5 * 60 * 1e3;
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
function defaultConfigPath(env = process.env) {
  if (env.TELECLAUDE_CONFIG) {
    return env.TELECLAUDE_CONFIG;
  }
  const base = env.XDG_CONFIG_HOME || path3.join(homedir(), ".config");
  return path3.join(base, "teleclaude", "config.yaml");
}
__name(defaultConfigPath, "defaultConfigPath");
function managedBotsPath(configFile = defaultConfigPath()) {
  return path3.join(path3.dirname(configFile), "managed-bots.yaml");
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
  const text4 = await readPrivate(file, false);
  const managedFile = managedBotsPath(file);
  const managed = await readPrivate(managedFile, true);
  return parseConfig(
    text4,
    file,
    managed === void 0 ? void 0 : { text: managed, source: managedFile }
  );
}
__name(loadConfig, "loadConfig");
async function loadClientConfig(file = defaultConfigPath(), env = process.env) {
  if (env.TELECLAUDE_SOCKET || env.TELECLAUDE_SANDBOX && env.TELECLAUDE_SSH) {
    try {
      await stat(file);
    } catch {
      return withRemoteFromEnv(void 0, env);
    }
  }
  return withRemoteFromEnv(await loadConfig(file), env);
}
__name(loadClientConfig, "loadClientConfig");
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
__name(mergeManaged, "mergeManaged");
function warningsFor(config, botName) {
  const all = config.warnings ?? [];
  if (botName === void 0 || config.botWarnings === void 0) {
    return [...all];
  }
  const others = /* @__PURE__ */ new Set();
  for (const [name, list3] of config.botWarnings) {
    if (name !== botName) {
      for (const warning of list3) {
        others.add(warning);
      }
    }
  }
  return all.filter((warning) => !others.has(warning));
}
__name(warningsFor, "warningsFor");
function parseConfig(text4, source = "config", managed, options = {}) {
  const { value, warnings, scoped } = collectUnknownKeys(
    () => parseConfigBody(text4, source, managed, options)
  );
  return warnings.length === 0 ? value : { ...value, warnings, ...scoped.size > 0 && { botWarnings: scoped } };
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
    for (const [name, value] of Object.entries(telegram)) {
      const where = `${source}: ${section}.${name}`;
      const canonical = canonicalBotName(environment, name);
      const outerScope = setWarningScope(canonical);
      try {
        if (!BOT_NAME.test(name)) {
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
        const watch = bot.watch === void 0 || bot.watch === null ? void 0 : parseWatch(bot.watch, `${where}.watch`, baseOf("watch"));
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
        const webhookRepo = watch?.github?.repos.find((repo) => !isPolled(repo));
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
function invalidBotError(config, name) {
  const reason = config.invalidBots?.get(name);
  return reason === void 0 ? void 0 : new ConfigError(`bot "${name}" is not usable: its configuration is invalid: ${reason}`);
}
__name(invalidBotError, "invalidBotError");
function resolveBot(config, options = {}) {
  const { projectDir, env = process.env } = options;
  const choose = /* @__PURE__ */ __name((name, why) => {
    const invalid = invalidBotError(config, name);
    if (invalid !== void 0) {
      throw invalid;
    }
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
    const dir = path3.resolve(projectDir);
    let best;
    for (const candidate of config.projects.keys()) {
      const contains = dir === candidate || dir.startsWith(candidate + path3.sep);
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
  const commands = parseCommandEntries(value, where, { baseDir, apps: true });
  if (!commands.has("start")) {
    commands.set("start", { description: DEFAULT_START_DESCRIPTION });
  }
  return commands;
}
__name(parseCommands, "parseCommands");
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
__name(parseCommandEntries, "parseCommandEntries");
function checkHandlerFiles(dir, run3, at) {
  let info;
  try {
    info = statSync(dir);
  } catch (error) {
    throw new ConfigError(`${at}.dir: cannot read ${dir}: ${error.message}`);
  }
  if (!info.isDirectory()) {
    throw new ConfigError(`${at}.dir: ${dir} is not a folder`);
  }
  if (typeof run3 !== "string" || run3.trim() === "" || path3.isAbsolute(run3) || run3.split(/[\\/]/).includes("..")) {
    throw new ConfigError(`${at}.run must be a file in the handler's folder`);
  }
  const file = path3.join(dir, run3.trim());
  let isFile = false;
  try {
    isFile = statSync(file).isFile();
  } catch (error) {
    throw new ConfigError(`${at}.run: cannot read ${file}: ${error.message}`);
  }
  if (!isFile) {
    throw new ConfigError(`${at}.run: ${file} is not a file`);
  }
  return run3.trim();
}
__name(checkHandlerFiles, "checkHandlerFiles");
function checkHandlerArgs(args, at) {
  if (!Array.isArray(args) || args.length > 32 || !args.every((arg) => typeof arg === "string" && arg.length <= 1024)) {
    throw new ConfigError(`${at}.args must be a list of up to 32 texts`);
  }
  return args;
}
__name(checkHandlerArgs, "checkHandlerArgs");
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
__name(checkCodeAccess, "checkCodeAccess");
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
  if (path3.isAbsolute(expanded)) {
    dir = expanded;
  } else if (baseDir !== void 0) {
    dir = path3.resolve(baseDir, expanded);
  } else {
    throw new ConfigError(`${at}.handler.dir must be an absolute path (or start with ~/)`);
  }
  const run3 = checkHandlerFiles(dir, handler.run, `${at}.handler`);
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
    handler: { type: "code", dir, run: run3, args, ...env !== void 0 && { env } },
    access,
    limits,
    ...dialog !== void 0 && { dialog },
    ...capabilities !== void 0 && { capabilities }
  };
}
__name(parseCodeCommand, "parseCodeCommand");
function checkCapabilities(value, at) {
  const map2 = expectMap2(value, at);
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
__name(parseJobs, "parseJobs");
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
__name(checkHandlerEnv, "checkHandlerEnv");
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
__name(checkDialogMode, "checkDialogMode");
function checkCodeSpec(value, at) {
  const map2 = expectMap2(value, at);
  rejectUnknownKeys(map2, ["handler", "access", "limits", "dialog", "capabilities", "presses"], at);
  const handler = expectMap2(map2.handler, `${at}.handler`);
  rejectUnknownKeys(handler, ["type", "dir", "run", "args", "env"], `${at}.handler`);
  if (handler.type !== "code" || typeof handler.dir !== "string" || !path3.isAbsolute(handler.dir)) {
    throw new ConfigError(`${at}.handler must be {type: code} with an absolute dir`);
  }
  const run3 = checkHandlerFiles(handler.dir, handler.run, `${at}.handler`);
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
    handler: { type: "code", dir: handler.dir, run: run3, args, ...env !== void 0 && { env } },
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
__name(checkCodeSpec, "checkCodeSpec");
var PHOTO_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
var MAX_PHOTO_BYTES = 10 * 1024 * 1024;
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
__name(checkPhoto, "checkPhoto");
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
__name(parseDelegate, "parseDelegate");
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
__name(parseTriageHistory, "parseTriageHistory");
function parseTriageHandoff(value, where) {
  const map2 = expectMap2(value, where);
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
function expectMap2(value, where) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be a mapping`);
  }
  return value;
}
__name(expectMap2, "expectMap");
var OS_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
var MAX_SHARED_SOCKET = 100;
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
__name(parseSocketPath, "parseSocketPath");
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
__name(parseShare, "parseShare");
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
__name(parseFacts, "parseFacts");
function withRemoteFromEnv(config, env = process.env) {
  const socket = env.TELECLAUDE_SOCKET;
  const sandbox = env.TELECLAUDE_SANDBOX;
  if (sandbox !== void 0 && sandbox !== "" && !/^[a-z][a-z0-9-]{0,31}$/.test(sandbox)) {
    throw new ConfigError("TELECLAUDE_SANDBOX must name a sandbox profile");
  }
  const ssh = sandbox === void 0 || sandbox === "" || socket !== void 0 && socket !== "" ? void 0 : env.TELECLAUDE_SSH;
  if ((socket === void 0 || socket === "") && (ssh === void 0 || ssh === "")) {
    if (config === void 0) {
      throw new ConfigError("no config file, and TELECLAUDE_SOCKET is not set");
    }
    return config;
  }
  const named = env.TELECLAUDE_BOT;
  if (named === void 0 || named === "") {
    throw new ConfigError(
      `${ssh === void 0 ? "TELECLAUDE_SOCKET" : "TELECLAUDE_SSH"} needs TELECLAUDE_BOT, the bot's name`
    );
  }
  const environment = named.startsWith("test:") ? "test" : "production";
  const name = environment === "test" ? named.slice(5) : named;
  if (!BOT_NAME.test(name)) {
    throw new ConfigError("TELECLAUDE_BOT: bot names may contain only letters, digits, _ and -");
  }
  const remote = ssh !== void 0 && ssh !== "" ? {
    ssh: parseSshRemote(ssh, env.TELECLAUDE_SSH_COMMAND || void 0, "TELECLAUDE_SSH"),
    sandbox
  } : {
    socket: parseSocketPath(socket, "TELECLAUDE_SOCKET"),
    ...sandbox !== void 0 && sandbox !== "" && { sandbox }
  };
  const bot = remoteBot(environment, name, remote);
  const bots = new Map(config?.bots ?? []);
  bots.set(bot.name, bot);
  return {
    ...config ?? { projects: /* @__PURE__ */ new Map() },
    bots
  };
}
__name(withRemoteFromEnv, "withRemoteFromEnv");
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
  const value = {
    ...watch?.github !== void 0 && { watch: watch.github },
    ...webhooks?.github !== void 0 && { webhook: webhooks.github },
    ...github.value !== void 0 && { access: github.value, accessAt: github.at }
  };
  return [
    ...(extensions ?? []).filter((entry) => entry !== section),
    { name: "github", value, where: section?.where ?? `${where}.extensions.github` }
  ];
}
__name(withGithubSection, "withGithubSection");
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
__name(parseExtensionPaths, "parseExtensionPaths");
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
__name(parseTags, "parseTags");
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
__name(asConfigError, "asConfigError");
function looseRouteSpecOf(map2, where, options) {
  return asConfigError(() => parseLooseRouteSpec(routeKeysOf(map2), where, options));
}
__name(looseRouteSpecOf, "looseRouteSpecOf");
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
__name(parseTagStranger, "parseTagStranger");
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
__name(parseAlerts, "parseAlerts");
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
__name(parseSecretary, "parseSecretary");
function parsePeerLimits(value, where) {
  if (value === void 0 || value === null) {
    return DEFAULT_PEER_LIMITS;
  }
  const map2 = expectMap2(value, where);
  rejectUnknownKeys(map2, ["rate-per-minute", "max-chain"], where);
  const count2 = /* @__PURE__ */ __name((key, fallback) => {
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
    ratePerMinute: count2("rate-per-minute", DEFAULT_PEER_LIMITS.ratePerMinute),
    maxChain: count2("max-chain", DEFAULT_PEER_LIMITS.maxChain)
  };
}
__name(parsePeerLimits, "parsePeerLimits");
var DMS_LEVEL_KEYS = [...ROUTE_SPEC_KEYS, "response", "photo"];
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
__name(parseWelcomeSources, "parseWelcomeSources");
function parseWelcomeAnswer(value, where, baseDir) {
  const map2 = expectMap2(value, where);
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
__name(parseWatch, "parseWatch");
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
__name(parseAllWatch, "parseAllWatch");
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
__name(parseTopicWatches, "parseTopicWatches");
var TOPIC_WATCH_KEYS = ["route", "instructions", "model", "session", "role", "from", "events"];
var TOPIC_WATCH_FILE_KEYS = ["instructions-file", "triage", "delegate", "stranger"];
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
function parsePublicUrl(value, where) {
  if (typeof value !== "string" || !/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._~-]+)*$/.test(value.trim())) {
    throw new ConfigError(
      `${where} must be the https URL the tunnel serves the base path as, such as https://example.com/tlc (no trailing slash)`
    );
  }
  return value.trim();
}
__name(parsePublicUrl, "parsePublicUrl");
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
__name(parseWebhooks, "parseWebhooks");
var DEFAULT_TELEGRAM_BUDGET = { perMinute: 20, burst: 5 };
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
__name(parseTelegramBudget, "parseTelegramBudget");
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
__name(parseTelegramSettings, "parseTelegramSettings");
function parseApiRoot(value, where) {
  const text4 = typeof value === "string" ? value.trim() : void 0;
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
  const count2 = /* @__PURE__ */ __name((key, max) => {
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
  set("rate", count2("rate", 1e4));
  set("burst", count2("burst", 1e5));
  set("sendBufferBytes", size("send-buffer", 64 * 1024 * 1024));
  set("connectionsPerGroup", count2("connections-per-group", 1e4));
  set("socketsPerPerson", count2("sockets-per-person", 1e3));
  set("groupsPerSocket", count2("groups-per-socket", 1e3));
  set("ticketTtlMs", time("ticket-ttl"));
  set("admitTimeoutMs", time("admit-timeout"));
  set("admissionsPerMinute", count2("admissions-per-minute", 1e5));
  set("appBytesPerSecond", size("app-bytes-per-second", 1024 * 1024 * 1024));
  set("botBytesPerSecond", size("bot-bytes-per-second", 1024 * 1024 * 1024));
  if (limits.burst < 1 || limits.sendBufferBytes < limits.maxMessageBytes) {
    throw new ConfigError(`${where}.send-buffer must be at least max-message`);
  }
  return limits;
}
__name(parseRelayLimits, "parseRelayLimits");
var LINKS_KEYS = ["upload-max-size", "keep-uploads", "secret-folders"];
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
__name(parseLinksConfig, "parseLinksConfig");
var PERMANENT_APP_KEYS = ["mount", "dir", "title", "access", "manifest", "files"];
var PERMANENT_OWN_FIELDS = ["id", "title", "access"];
function parsePermanentManifest(value, at) {
  const patch = expectMap2(value, at);
  for (const key of Object.keys(patch)) {
    if (PERMANENT_OWN_FIELDS.includes(key)) {
      throw new ConfigError(`${at}.${key}: set it on the permanent app itself, not in manifest:`);
    }
  }
  return patch;
}
__name(parsePermanentManifest, "parsePermanentManifest");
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
__name(parsePermanentFiles, "parsePermanentFiles");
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
__name(parseApps2, "parseApps");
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
__name(parseStatusMessage, "parseStatusMessage");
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
__name(parseDeliverEdits, "parseDeliverEdits");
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
function optionalBoolean(value, where) {
  if (value !== void 0 && typeof value !== "boolean") {
    throw new ConfigError(`${where} must be true or false`);
  }
  return value;
}
__name(optionalBoolean, "optionalBoolean");
function expandHome(file) {
  return file === "~" || file.startsWith("~/") ? path3.join(homedir(), file.slice(1)) : file;
}
__name(expandHome, "expandHome");
function expectBot(value, bots, invalidBots, where) {
  if (typeof value !== "string" || !(bots.has(value) || invalidBots.has(value))) {
    throw new ConfigError(`${where} must name a bot configured under telegram`);
  }
}
__name(expectBot, "expectBot");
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
__name(resolvePath, "resolvePath");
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
__name(parseInstructionsFrom, "parseInstructionsFrom");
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
__name(parseRoleTools, "parseRoleTools");
var ROLE_GITHUB_APP = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
var TOOL_RULE = /^[A-Za-z0-9_.*-]+(\(.+\))?$/;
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
__name(parseRolePick, "parseRolePick");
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
  const out = { ...DEFAULT_RUNNER_STALL };
  for (const key of keys) {
    if (map2[key] !== void 0) {
      out[key] = parseShortDuration(map2[key], `${where}.${key}`);
    }
  }
  return out;
}
__name(parseRunnerStall, "parseRunnerStall");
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
    path3.isAbsolute(source) ? path3.dirname(source) : void 0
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
  const values2 = raw === null || raw === void 0 ? {} : expectMap2(raw, file);
  for (const key of Object.keys(values2)) {
    if (SECRET_BOT_KEYS.includes(key)) {
      throw new ConfigError(`${file}: ${key} may not be in a settings file; keep it in ${source}`);
    }
    if (key === "telegram" && values2.telegram !== null && typeof values2.telegram === "object" && Object.hasOwn(values2.telegram, "api-root")) {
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
  const fileExtensionsMap = values2.extensions !== void 0 && values2.extensions !== null ? expectMap2(values2.extensions, `${file}: extensions`) : {};
  if (Object.hasOwn(fileExtensionsMap, "github")) {
    throw new ConfigError(
      `${file}: extensions.github may not be in a settings file (it holds the Apps' keys); keep it in ${source}`
    );
  }
  if (Object.hasOwn(own, "extensions") && Object.hasOwn(values2, "extensions")) {
    const inConfig = expectMap2(own.extensions, `${where}.extensions`);
    const inFile = expectMap2(values2.extensions, `${file}: extensions`);
    for (const name of Object.keys(inFile)) {
      if (Object.hasOwn(inConfig, name)) {
        throw new ConfigError(
          `${where}: extensions.${name} is set both in ${source} and in ${file}; keep it in one place`
        );
      }
    }
    const { extensions: _fileOnes, ...rest } = values2;
    return {
      bot: { ...own, ...rest, extensions: { ...inConfig, ...inFile } },
      keys: new Set(Object.keys(rest)),
      fileExtensions: new Set(Object.keys(inFile)),
      dir: path3.dirname(file)
    };
  }
  return {
    bot: { ...own, ...values2 },
    keys: new Set(Object.keys(values2)),
    dir: path3.dirname(file)
  };
}
__name(withSettings, "withSettings");
function normaliseDir(dir, where) {
  const expanded = dir === "~" || dir.startsWith("~/") ? path3.join(homedir(), dir.slice(1)) : dir;
  if (!path3.isAbsolute(expanded)) {
    throw new ConfigError(`${where}: paths must be absolute or start with ~/`);
  }
  return path3.resolve(expanded);
}
__name(normaliseDir, "normaliseDir");
function botList(config) {
  return [...config.bots.keys()].join(", ");
}
__name(botList, "botList");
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

// src/shared/chat-actions.ts
var CHAT_ACTION_DEFAULT_MS = 60 * 1e3;
var CHAT_ACTION_MAX_MS = 5 * 60 * 1e3;

// src/shared/extension-channel.ts
var MAX_CHANNEL_PAYLOAD = 64 * 1024;

// src/shared/budget.ts
var BUDGET_SOURCES = ["claude", "codex"];
var BUDGET_SEVERITIES = ["normal", "warning", "critical"];
var MAX_WINDOWS = 16;
var MAX_TEXT = 40;
function parseBudgetFact(value, where = "budget") {
  const record = objectOf(value, where);
  const source = record.source;
  if (typeof source !== "string" || !BUDGET_SOURCES.includes(source)) {
    throw new Error(`${where}.source must be one of ${BUDGET_SOURCES.join(", ")}`);
  }
  if (!Array.isArray(record.windows) || record.windows.length > MAX_WINDOWS) {
    throw new Error(`${where}.windows must be a list of at most ${MAX_WINDOWS}`);
  }
  const windows = record.windows.map(
    (item, index) => parseWindow(item, `${where}.windows[${index}]`)
  );
  if (typeof record.limited !== "boolean") {
    throw new Error(`${where}.limited must be true or false`);
  }
  const fact = {
    source,
    windows,
    limited: record.limited,
    at: count(record.at, `${where}.at`)
  };
  if (record.resetsAt !== void 0) {
    fact.resetsAt = count(record.resetsAt, `${where}.resetsAt`);
  }
  if (record.credits !== void 0) {
    fact.credits = parseCredits(record.credits, `${where}.credits`);
  }
  return fact;
}
__name(parseBudgetFact, "parseBudgetFact");
function parseWindow(value, where) {
  const record = objectOf(value, where);
  const window = {
    kind: text3(record.kind, `${where}.kind`),
    percent: percent(record.percent, `${where}.percent`)
  };
  if (record.label !== void 0) {
    window.label = text3(record.label, `${where}.label`);
  }
  if (record.resetsAt !== void 0) {
    window.resetsAt = count(record.resetsAt, `${where}.resetsAt`);
  }
  if (record.severity !== void 0) {
    if (!BUDGET_SEVERITIES.includes(record.severity)) {
      throw new Error(`${where}.severity must be one of ${BUDGET_SEVERITIES.join(", ")}`);
    }
    window.severity = record.severity;
  }
  return window;
}
__name(parseWindow, "parseWindow");
function parseCredits(value, where) {
  const record = objectOf(value, where);
  const credits = {};
  if (record.usedMinor !== void 0) {
    credits.usedMinor = count(record.usedMinor, `${where}.usedMinor`);
  }
  if (record.limitMinor !== void 0) {
    credits.limitMinor = count(record.limitMinor, `${where}.limitMinor`);
  }
  if (record.currency !== void 0) {
    credits.currency = text3(record.currency, `${where}.currency`);
  }
  if (record.balance !== void 0) {
    credits.balance = text3(record.balance, `${where}.balance`);
  }
  for (const key of ["enabled", "unlimited"]) {
    const flag3 = record[key];
    if (flag3 !== void 0) {
      if (typeof flag3 !== "boolean") {
        throw new Error(`${where}.${key} must be true or false`);
      }
      credits[key] = flag3;
    }
  }
  return credits;
}
__name(parseCredits, "parseCredits");
function budgetFromUsageOutput(output, at) {
  for (const line of output.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) {
      continue;
    }
    let record;
    try {
      record = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const report = usageReportOf(record);
    if (report !== void 0) {
      return budgetFromUsageReport(report, at);
    }
  }
  return void 0;
}
__name(budgetFromUsageOutput, "budgetFromUsageOutput");
function usageReportOf(record) {
  if (!isObject(record)) {
    return void 0;
  }
  if (isObject(record.usage_report)) {
    return record.usage_report;
  }
  if (isObject(record.message) && isObject(record.message.usage_report)) {
    return record.message.usage_report;
  }
  return void 0;
}
__name(usageReportOf, "usageReportOf");
function budgetFromUsageReport(report, at) {
  if (!isObject(report) || !isObject(report.rate_limits)) {
    return void 0;
  }
  const rateLimits = report.rate_limits;
  const rows = Array.isArray(rateLimits.limits) ? rateLimits.limits : [];
  const windows = [];
  for (const row of rows) {
    if (!isObject(row) || typeof row.percent !== "number" || !Number.isFinite(row.percent)) {
      continue;
    }
    const named = claudeWindowKind(row);
    if (named === void 0 || windows.some((window) => window.kind === named.kind)) {
      continue;
    }
    const resetsAt2 = isoMs(row.resets_at);
    const severity = BUDGET_SEVERITIES.includes(row.severity) ? row.severity : void 0;
    windows.push({
      ...named,
      percent: clampPercent(row.percent),
      ...resetsAt2 !== void 0 && { resetsAt: resetsAt2 },
      ...severity !== void 0 && { severity }
    });
    if (windows.length === MAX_WINDOWS) {
      break;
    }
  }
  const extra = isObject(rateLimits.extra_usage) ? rateLimits.extra_usage : isObject(report.extra_usage) ? report.extra_usage : void 0;
  const credits = extra === void 0 ? void 0 : claudeCredits(extra);
  if (windows.length === 0 && credits === void 0) {
    return void 0;
  }
  const full = windows.filter((window) => window.percent >= 100);
  const resetsAt = latest(full.map((window) => window.resetsAt));
  return {
    source: "claude",
    windows,
    limited: full.length > 0,
    ...resetsAt !== void 0 && { resetsAt },
    ...credits !== void 0 && { credits },
    at
  };
}
__name(budgetFromUsageReport, "budgetFromUsageReport");
function claudeWindowKind(row) {
  switch (row.kind) {
    case "session":
      return { kind: "five_hour" };
    case "weekly_all":
      return { kind: "seven_day" };
    case "weekly_scoped": {
      const scope2 = isObject(row.scope) ? row.scope : {};
      const name = (isObject(scope2.model) && typeof scope2.model.display_name === "string" ? scope2.model.display_name : void 0) ?? (isObject(scope2.surface) && typeof scope2.surface.display_name === "string" ? scope2.surface.display_name : void 0);
      if (name === void 0 || name.trim() === "") {
        return void 0;
      }
      const label = name.trim().slice(0, MAX_TEXT);
      const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      return { kind: `seven_day:${slug}`.slice(0, MAX_TEXT), label };
    }
    default:
      return typeof row.kind === "string" && row.kind !== "" ? { kind: row.kind.slice(0, MAX_TEXT) } : void 0;
  }
}
__name(claudeWindowKind, "claudeWindowKind");
function claudeCredits(extra) {
  const used = extra.used_credits;
  if (typeof used !== "number" || !Number.isFinite(used)) {
    return void 0;
  }
  const limit = extra.monthly_limit;
  return {
    usedMinor: Math.max(0, Math.round(used)),
    ...typeof limit === "number" && Number.isFinite(limit) && { limitMinor: Math.max(0, Math.round(limit)) },
    ...typeof extra.currency === "string" && extra.currency !== "" && { currency: extra.currency.slice(0, MAX_TEXT) },
    ...typeof extra.is_enabled === "boolean" && { enabled: extra.is_enabled }
  };
}
__name(claudeCredits, "claudeCredits");
function budgetFromCodex(result, at) {
  if (!isObject(result) || !isObject(result.rateLimits)) {
    return void 0;
  }
  const limits = result.rateLimits;
  const windows = [];
  for (const slot of [limits.primary, limits.secondary]) {
    if (!isObject(slot) || typeof slot.usedPercent !== "number") {
      continue;
    }
    if (!Number.isFinite(slot.usedPercent)) {
      continue;
    }
    const kind = codexWindowKind(slot.windowDurationMins);
    if (windows.some((window) => window.kind === kind)) {
      continue;
    }
    const resetsAt2 = secondsMs(slot.resetsAt);
    windows.push({
      kind,
      percent: clampPercent(slot.usedPercent),
      ...resetsAt2 !== void 0 && { resetsAt: resetsAt2 }
    });
  }
  let credits;
  if (isObject(limits.credits)) {
    const { balance, unlimited, hasCredits } = limits.credits;
    if (unlimited === true) {
      credits = { unlimited: true };
    } else if (typeof balance === "string" || typeof balance === "number") {
      credits = { balance: String(balance).slice(0, MAX_TEXT) };
    } else if (hasCredits === false) {
      credits = { balance: "0" };
    }
  }
  const reached = typeof limits.rateLimitReachedType === "string" && limits.rateLimitReachedType !== "" || limits.spendControlReached === true || result.ordinaryUsageAllowed === false;
  const full = windows.filter((window) => window.percent >= 100);
  const limited = reached || full.length > 0;
  if (windows.length === 0 && credits === void 0 && !limited) {
    return void 0;
  }
  const resetsAt = limited ? latest((full.length > 0 ? full : windows).map((window) => window.resetsAt)) : void 0;
  return {
    source: "codex",
    windows,
    limited,
    ...resetsAt !== void 0 && { resetsAt },
    ...credits !== void 0 && { credits },
    at
  };
}
__name(budgetFromCodex, "budgetFromCodex");
function codexWindowKind(minutes) {
  if (minutes === 300) {
    return "five_hour";
  }
  if (minutes === 10080) {
    return "seven_day";
  }
  return typeof minutes === "number" && Number.isSafeInteger(minutes) && minutes > 0 ? `${minutes}_min` : "window";
}
__name(codexWindowKind, "codexWindowKind");
function objectOf(value, where) {
  if (!isObject(value)) {
    throw new Error(`${where} must be an object`);
  }
  return value;
}
__name(objectOf, "objectOf");
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
__name(isObject, "isObject");
function text3(value, where) {
  if (typeof value !== "string" || value.trim() === "" || value.length > MAX_TEXT) {
    throw new Error(`${where} must be 1-${MAX_TEXT} characters`);
  }
  return value;
}
__name(text3, "text");
function percent(value, where) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1e3) {
    throw new Error(`${where} must be a number from 0 to 1000`);
  }
  return value;
}
__name(percent, "percent");
function count(value, where) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${where} must be a whole number, 0 or more`);
  }
  return value;
}
__name(count, "count");
function clampPercent(value) {
  return Math.min(1e3, Math.max(0, Math.round(value * 10) / 10));
}
__name(clampPercent, "clampPercent");
function isoMs(value) {
  if (typeof value !== "string") {
    return void 0;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : void 0;
}
__name(isoMs, "isoMs");
function secondsMs(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value * 1e3) : void 0;
}
__name(secondsMs, "secondsMs");
function latest(values2) {
  let found;
  for (const value of values2) {
    if (value !== void 0) {
      found = Math.max(found ?? 0, value);
    }
  }
  return found;
}
__name(latest, "latest");

// src/shared/timers.ts
var MAX_AHEAD_MS = 10 * 366 * 864e5;

// src/shared/protocol.ts
var LIMITS = {
  sessionId: 256,
  label: 256,
  text: 64 * 1024,
  /** Telegram checks the real limit; this only keeps requests sane. */
  inlinePlaceholder: 256
};
var MAX_SESSION_DEADLINE_MS = 24 * 60 * 60 * 1e3;
var DEFAULT_COLLECT_DEADLINE_MS = 5 * 60 * 1e3;
var MAX_SESSION_SETTINGS_BYTES = 64 * 1024;
var MAX_EXTENSION_INPUT = 256 * 1024;
var TRANSFER_CHUNK_BYTES = 512 * 1024;
var ProtocolError = class extends Error {
  static {
    __name(this, "ProtocolError");
  }
  name = "ProtocolError";
};
var MAX_KEEP_MS = 10 * 366 * 24 * 60 * 60 * 1e3;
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
__name(parseServerMessage, "parseServerMessage");
var MAX_DRAFT_ID = 2 ** 31 - 1;

// src/shared/client.ts
var SwitchboardError = class extends Error {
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
var requestWrapper;
var SwitchboardConnection = class _SwitchboardConnection {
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

// src/shared/exit.ts
function flushed(streams) {
  return Promise.all(
    streams.map(
      (stream) => new Promise((resolve) => {
        stream.write("", () => resolve());
      })
    )
  ).then(() => void 0);
}
__name(flushed, "flushed");
async function exitFlushed(code) {
  await flushed([process.stdout, process.stderr]);
  process.exit(code);
}
__name(exitFlushed, "exitFlushed");

// src/shared/measure-facts.ts
import { lstat as lstat3, opendir, statfs } from "node:fs/promises";
import { availableParallelism, loadavg } from "node:os";
import path4 from "node:path";
function measureLoad(now) {
  return { avg5: loadavg()[1] ?? 0, cpus: Math.max(1, availableParallelism()), at: now };
}
__name(measureLoad, "measureLoad");
async function measureDisk(dir, now) {
  const stats = await statfs(dir);
  return {
    free: Math.max(0, Math.floor(stats.bavail * stats.bsize)),
    total: Math.max(0, Math.floor(stats.blocks * stats.bsize)),
    at: now
  };
}
__name(measureDisk, "measureDisk");
async function measureDirSize(dir, options) {
  const clock = options.clock ?? Date.now;
  const started = clock();
  const deadline = started + options.budgetMs;
  const seen = /* @__PURE__ */ new Set();
  let bytes = 0;
  let unreadable = 0;
  let timedOut = false;
  const out = /* @__PURE__ */ __name(() => {
    if (options.signal?.aborted === true || clock() >= deadline) {
      timedOut = true;
    }
    return timedOut;
  }, "out");
  const count2 = /* @__PURE__ */ __name((stats) => {
    if (stats.nlink > 1 && !stats.isDirectory()) {
      const key = `${stats.dev}:${stats.ino}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
    }
    bytes += Number.isFinite(stats.blocks) ? stats.blocks * 512 : stats.size;
  }, "count");
  try {
    count2(await lstat3(dir));
  } catch {
    return { bytes: 0, complete: false, at: started, unreadable: 1, timedOut: false };
  }
  const pending = [dir];
  while (pending.length > 0 && !out()) {
    const current = pending.pop();
    const entries = [];
    try {
      const handle = await opendir(current);
      for await (const entry of handle) {
        entries.push(entry);
      }
    } catch {
      unreadable++;
      continue;
    }
    for (let i = 0; i < entries.length && !out(); i += 64) {
      const slice = entries.slice(i, i + 64);
      const stats = await Promise.all(
        slice.map(
          (entry) => lstat3(path4.join(current, entry.name)).catch(() => {
            unreadable++;
            return void 0;
          })
        )
      );
      stats.forEach((stat4, index) => {
        if (stat4 === void 0) {
          return;
        }
        count2(stat4);
        if (stat4.isDirectory()) {
          pending.push(path4.join(current, slice[index].name));
        }
      });
    }
  }
  return {
    bytes,
    complete: !timedOut && unreadable === 0,
    at: started,
    unreadable,
    timedOut
  };
}
__name(measureDirSize, "measureDirSize");

// src/shared/restart.ts
import { readFile as readFile2 } from "node:fs/promises";
var RestartError = class extends Error {
  static {
    __name(this, "RestartError");
  }
  name = "RestartError";
};
async function restartSwitchboard(target, deps) {
  const timeoutMs = deps.timeoutMs ?? 1e4;
  const connect2 = deps.connect ?? ((socket) => SwitchboardConnection.connect(socket));
  const alive = deps.ownProcessAlive ?? ownProcessAlive;
  const kill = deps.kill ?? ((pid2, signal) => process.kill(pid2, signal));
  const sleep3 = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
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
      await sleep3(100);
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
      `the switchboard (pid ${pid}) did not exit after SIGTERM; stop it by hand (${reason})`
    );
  }
  return { stopped: "signalled", pid, reason };
}
__name(restartSwitchboard, "restartSwitchboard");
async function lockPid(file) {
  const text4 = await readFile2(file, "utf8").catch(() => "");
  const pid = Number.parseInt(text4.trim(), 10);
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

// src/shared/switchboard.ts
import { readFileSync as readFileSync4 } from "node:fs";
import { appendFile as appendFile2, rm as rm2 } from "node:fs/promises";
import { homedir as homedir3 } from "node:os";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// src/shared/installed-builds.ts
import { existsSync as existsSync2, readFileSync as readFileSync3 } from "node:fs";
import { homedir as homedir2 } from "node:os";
import path6 from "node:path";

// src/shared/version.ts
import { existsSync, readFileSync as readFileSync2 } from "node:fs";
import path5 from "node:path";
import { fileURLToPath } from "node:url";
function readBuild(fromFile = fileURLToPath(import.meta.url)) {
  const root = pluginRoot(fromFile);
  return root === void 0 ? { version: "unknown" } : buildIn(root, path5.join(root, ".claude-plugin", "plugin.json"));
}
__name(readBuild, "readBuild");
function pluginRoot(fromFile = fileURLToPath(import.meta.url)) {
  let dir = path5.dirname(fromFile);
  for (let level = 0; level < 5; level++) {
    if (existsSync(path5.join(dir, ".claude-plugin", "plugin.json"))) {
      return dir;
    }
    dir = path5.dirname(dir);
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
    const release = readFileSync2(path5.join(root, "RELEASE"), "utf8");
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
function parseVersion(text4) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    text4.trim()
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
function busyWith(status) {
  const busy = [];
  if ((status.transcriptionQueue ?? 0) > 0) {
    busy.push(`${status.transcriptionQueue} voice note(s) being transcribed`);
  }
  if ((status.pendingPermissions ?? 0) > 0) {
    busy.push(`${status.pendingPermissions} permission prompt(s) waiting`);
  }
  if (status.transcription?.startsWith("installing") === true) {
    busy.push("installing transcription");
  }
  return busy.length === 0 ? void 0 : busy.join(", ");
}
__name(busyWith, "busyWith");
var MAX_RESTARTS = 3;
var SwitchboardUpgrader = class {
  static {
    __name(this, "SwitchboardUpgrader");
  }
  #options;
  #timer;
  #deferredSince;
  /** Restarts in a row that still left an older switchboard running. */
  #restarts = 0;
  constructor(options) {
    this.#options = options;
  }
  /** The reason the switchboard is given: "updating to 0.1.59 (464250dfac18)". */
  get reason() {
    return `updating to ${buildLabel(this.#options.own)}`;
  }
  /** Checks a freshly connected switchboard. A failed status check counts as current. */
  async check() {
    let status;
    try {
      status = await this.#options.status();
    } catch (error) {
      this.#options.log?.(`could not check the switchboard's build: ${error.message}`);
      return "current";
    }
    if (!shouldUpgrade(this.#options.own, status, this.#options.ownInstalledAt)) {
      this.#clear();
      this.#restarts = 0;
      return "current";
    }
    const now = (this.#options.now ?? Date.now)();
    const busy = busyWith(status);
    const maxDefer = this.#options.maxDeferMs ?? 15 * 6e4;
    this.#deferredSince ??= now;
    if (busy !== void 0 && now - this.#deferredSince < maxDefer) {
      this.#options.log?.(
        `switchboard runs ${statusLabel(status)}, older than ${buildLabel(this.#options.own)}; restarting it once it is idle (${busy})`
      );
      this.#schedule();
      return "deferred";
    }
    this.#clear();
    if (this.#restarts >= MAX_RESTARTS) {
      if (this.#restarts === MAX_RESTARTS) {
        this.#restarts++;
        this.#options.log?.(
          `switchboard still runs ${statusLabel(status)} after ${MAX_RESTARTS} restarts; leaving it`
        );
      }
      return "current";
    }
    const cannot = await this.#options.cannotStart?.();
    if (cannot !== void 0) {
      this.#options.log?.(
        `switchboard runs ${statusLabel(status)}, older than ${buildLabel(this.#options.own)}, but is left running: a new one could not start (${cannot})`
      );
      return "current";
    }
    this.#restarts++;
    this.#options.log?.(
      `switchboard runs ${statusLabel(status)}, older than ${buildLabel(this.#options.own)}; restarting it`
    );
    await this.#options.restart(this.reason);
    return "restarted";
  }
  /** Stops looking again (the session ends). */
  stop() {
    this.#clear();
  }
  #schedule() {
    if (this.#timer !== void 0) {
      return;
    }
    this.#timer = setTimeout(() => {
      this.#timer = void 0;
      this.check().catch((error) => {
        this.#options.log?.(`upgrading the switchboard failed: ${error.message}`);
      });
    }, this.#options.recheckMs ?? 3e4);
    this.#timer.unref?.();
  }
  #clear() {
    if (this.#timer !== void 0) {
      clearTimeout(this.#timer);
      this.#timer = void 0;
    }
    this.#deferredSince = void 0;
  }
};
function statusLabel(status) {
  return buildLabel({
    version: status.version ?? "unknown",
    ...status.source !== void 0 && { source: status.source }
  });
}
__name(statusLabel, "statusLabel");

// src/shared/installed-builds.ts
function installPlaces(env = process.env, home = homedir2()) {
  return {
    claudeConfigDir: env.CLAUDE_CONFIG_DIR || path6.join(home, ".claude"),
    installation: env.TELECLAUDE_HOME || path6.join(home, ".local", "share", "teleclaude")
  };
}
__name(installPlaces, "installPlaces");
function switchboardScriptIn(root) {
  return path6.join(root, "dist", "switchboard.mjs");
}
__name(switchboardScriptIn, "switchboardScriptIn");
function installedRoots(ownRoot, places) {
  const root = path6.resolve(ownRoot);
  const cache = path6.join(path6.resolve(places.claudeConfigDir), "plugins", "cache") + path6.sep;
  if (root.startsWith(cache)) {
    return claudeCodeRoots(places.claudeConfigDir);
  }
  const releases = path6.join(path6.resolve(places.installation), "releases");
  if (path6.dirname(root) === releases) {
    return [path6.join(places.installation, "current")];
  }
  return [];
}
__name(installedRoots, "installedRoots");
function claudeCodeRoots(configDir) {
  let list3;
  try {
    list3 = JSON.parse(
      readFileSync3(path6.join(configDir, "plugins", "installed_plugins.json"), "utf8")
    );
  } catch {
    return [];
  }
  const plugins = list3?.plugins;
  if (plugins === null || typeof plugins !== "object") {
    return [];
  }
  const roots = [];
  for (const [key, value] of Object.entries(plugins)) {
    if (!key.startsWith("teleclaude@")) {
      continue;
    }
    for (const entry of [].concat(value)) {
      const installPath = entry?.installPath;
      if (typeof installPath === "string") {
        roots.push(installPath);
      }
    }
  }
  return roots;
}
__name(claudeCodeRoots, "claudeCodeRoots");
function newestSwitchboard(own, roots) {
  let best = own;
  for (const root of roots) {
    const script = switchboardScriptIn(root);
    if (!existsSync2(script)) {
      continue;
    }
    const build = readBuild(script);
    const order = compareVersions(build.version, best.build.version);
    if (order !== void 0 && order > 0) {
      best = { script, build };
    }
  }
  return best;
}
__name(newestSwitchboard, "newestSwitchboard");
function newerInstalledBuild(own, ownRoot, places = installPlaces()) {
  if (ownRoot === void 0) {
    return void 0;
  }
  const newest = newestSwitchboard(own, installedRoots(ownRoot, places));
  return newest === own ? void 0 : newest;
}
__name(newerInstalledBuild, "newerInstalledBuild");
function newerBuildNote(own, newer) {
  return `teleclaude ${buildLabel(newer)} is installed, newer than this session's ${buildLabel(own)}, and the config may use what only the newer build reads: restart this session (or reload its plugins) to run on it`;
}
__name(newerBuildNote, "newerBuildNote");

// src/shared/launcher.ts
import { spawn as nodeSpawn } from "node:child_process";
import { appendFile, open as open2, stat as stat2 } from "node:fs/promises";

// src/shared/scope.ts
import { existsSync as existsSync3 } from "node:fs";
import path7 from "node:path";
var SCOPE_PREFIX = "teleclaude-switchboard-";
function escapeUnitName(text4) {
  let out = "";
  const bytes = Buffer.from(text4, "utf8");
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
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
function switchboardScopeUnit(bot) {
  return `${SCOPE_PREFIX}${escapeUnitName(bot)}.scope`;
}
__name(switchboardScopeUnit, "switchboardScopeUnit");
var realHost = /* @__PURE__ */ __name(() => ({
  platform: process.platform,
  env: process.env,
  exists: existsSync3
}), "realHost");
function canUseScope(host = realHost()) {
  if (host.platform !== "linux" || !host.exists("/run/systemd/system")) {
    return false;
  }
  if (host.env.DBUS_SESSION_BUS_ADDRESS) {
    return true;
  }
  const runtime = host.env.XDG_RUNTIME_DIR;
  return runtime !== void 0 && runtime !== "" && host.exists(path7.join(runtime, "bus"));
}
__name(canUseScope, "canUseScope");
function scopeCommand(unit, command) {
  return [
    "systemd-run",
    "--user",
    "--scope",
    `--unit=${unit}`,
    "--collect",
    "--quiet",
    "--",
    ...command
  ];
}
__name(scopeCommand, "scopeCommand");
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
__name(classifyScopeFailure, "classifyScopeFailure");

// src/shared/launcher.ts
async function connectOrStart(options) {
  try {
    return await options.connect();
  } catch {
  }
  if (options.command[0] === void 0) {
    throw new Error("no switchboard command given");
  }
  const spawn3 = options.spawn ?? nodeSpawn;
  const what = options.what ?? "the switchboard";
  const start = /* @__PURE__ */ __name(async (argv) => {
    const [executable, ...args] = argv;
    const state = {};
    const log = await open2(options.logPath, "a", 384);
    try {
      const child = spawn3(executable, args, {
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
  const note2 = /* @__PURE__ */ __name((text4) => appendFile(options.logPath, `[teleclaude launcher] ${(/* @__PURE__ */ new Date()).toISOString()} ${text4}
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
        const failure = classifyScopeFailure(await readFrom(options.logPath, logStart));
        if (failure === "exists") {
          existing = true;
        } else if (failure === "systemd-run") {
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
__name(connectOrStart, "connectOrStart");
async function logSize(file) {
  try {
    return (await stat2(file)).size;
  } catch {
    return 0;
  }
}
__name(logSize, "logSize");
async function readFrom(file, offset) {
  try {
    const handle = await open2(file, "r");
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
__name(readFrom, "readFrom");

// src/shared/legacy-names.ts
import { execFile as execFile2 } from "node:child_process";
import { lstat as lstat4, readFile as readFile3, rename } from "node:fs/promises";
var LEGACY_SCOPE_PREFIX = "teleclaude-sidecar-";
var LEGACY_SCRIPT = /(^|[/\\])sidecar\.mjs$/;
function legacyScopeUnit(bot) {
  return `${LEGACY_SCOPE_PREFIX}${escapeUnitName(bot)}.scope`;
}
__name(legacyScopeUnit, "legacyScopeUnit");
async function findLegacySidecar(lock, host) {
  const pid = await lockPid(lock);
  if (pid === void 0 || pid === process.pid || !host.alive(pid)) {
    return void 0;
  }
  const scope2 = scopeOf(await host.cgroup(pid));
  const args = await host.commandLine(pid);
  const runsSidecar = args?.some((arg) => LEGACY_SCRIPT.test(arg)) === true;
  if (!runsSidecar && scope2 === void 0) {
    return void 0;
  }
  return { pid, ...scope2 !== void 0 && { scope: scope2 } };
}
__name(findLegacySidecar, "findLegacySidecar");
function scopeOf(cgroup) {
  for (const line of (cgroup ?? "").split("\n")) {
    const unit = line.trim().split("/").pop();
    if (unit?.startsWith(LEGACY_SCOPE_PREFIX) && unit.endsWith(".scope")) {
      return unit;
    }
  }
  return void 0;
}
__name(scopeOf, "scopeOf");
async function stopLegacySidecar(bot, paths, host = realLegacyHost()) {
  const found = await findLegacySidecar(paths.lock, host);
  if (found === void 0) {
    return void 0;
  }
  const outcome = await host.stop(paths);
  const how = outcome.stopped === "signalled" ? `with SIGTERM (${outcome.reason})` : outcome.stopped === "requested" ? "on request" : "(it had exited)";
  const unit = found.scope ?? legacyScopeUnit(bot);
  const scopeStopped = (await host.legacyScopes()).includes(unit) && await host.stopScope(unit) ? `; stopped ${unit}` : "";
  return `stopped the old sidecar of ${bot} (pid ${found.pid}${found.scope === void 0 ? "" : `, ${found.scope}`}) ${how}${scopeStopped}`;
}
__name(stopLegacySidecar, "stopLegacySidecar");
function run2(command, args) {
  return new Promise((resolve) => {
    execFile2(
      command,
      args,
      { timeout: 1e4, encoding: "utf8" },
      (error, stdout) => resolve(error === null ? stdout : void 0)
    );
  });
}
__name(run2, "run");
function realLegacyHost() {
  return {
    commandLine: /* @__PURE__ */ __name(async (pid) => {
      if (process.platform === "linux") {
        const raw = await readFile3(`/proc/${pid}/cmdline`, "utf8").catch(() => void 0);
        return raw?.split("\0").filter((arg) => arg !== "");
      }
      const out = await run2("ps", ["-o", "command=", "-p", String(pid)]);
      return out?.trim().split(/\s+/);
    }, "commandLine"),
    cgroup: /* @__PURE__ */ __name((pid) => process.platform === "linux" ? readFile3(`/proc/${pid}/cgroup`, "utf8").catch(() => void 0) : Promise.resolve(void 0), "cgroup"),
    alive: ownProcessAlive,
    stopScope: /* @__PURE__ */ __name(async (unit) => process.platform === "linux" && await run2("systemctl", ["--user", "stop", "--", unit]) !== void 0, "stopScope"),
    legacyScopes: /* @__PURE__ */ __name(async () => {
      if (process.platform !== "linux") {
        return [];
      }
      const out = await run2("systemctl", [
        "--user",
        "list-units",
        "--type=scope",
        "--all",
        "--plain",
        "--no-legend",
        "--",
        `${LEGACY_SCOPE_PREFIX}*`
      ]);
      return (out ?? "").split("\n").map((line) => line.trim().split(/\s+/)[0] ?? "").filter((unit) => unit.startsWith(LEGACY_SCOPE_PREFIX) && unit.endsWith(".scope"));
    }, "legacyScopes"),
    stop: /* @__PURE__ */ __name((target) => restartSwitchboard(target, {
      sessionId: "switchboard",
      reason: "replaced by the switchboard (the sidecar's new name)"
    }), "stop")
  };
}
__name(realLegacyHost, "realLegacyHost");

// src/shared/project.ts
var import_yaml5 = __toESM(require_dist(), 1);
var MAX_PROJECT_FILE_BYTES = 64 * 1024;

// src/shared/ssh-relay.ts
import { spawn } from "node:child_process";
import { hostname, userInfo } from "node:os";
import { Duplex } from "node:stream";
var defaultSpawner = /* @__PURE__ */ __name((args) => spawn("ssh", args, { stdio: ["pipe", "pipe", "pipe"] }), "defaultSpawner");
function localIdentity() {
  return { user: userInfo().username, host: thisHostName(hostname()) };
}
__name(localIdentity, "localIdentity");
var MAX_STDERR = 4096;
async function connectOverSsh(ssh, bot, deps = {}) {
  const child = (deps.spawn ?? defaultSpawner)(sshArgs(ssh, bot, deps.sandbox));
  const { stdin, stdout, stderr } = child;
  if (stdin === null || stdout === null) {
    child.kill();
    throw new Error("ssh started without pipes");
  }
  let errors = "";
  stderr?.setEncoding("utf8");
  stderr?.on("data", (chunk) => {
    errors = (errors + chunk).slice(-MAX_STDERR);
  });
  const exited = new Promise((resolve) => {
    child.once("exit", (code) => resolve(code));
    child.once("error", (error) => {
      errors = (errors + error.message).slice(-MAX_STDERR);
      resolve(null);
    });
  });
  const stream = Duplex.from({ readable: stdout, writable: stdin });
  void exited.then(() => stream.destroy());
  stream.on("close", () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
    }
  });
  const connection = SwitchboardConnection.fromStream(stream);
  const identity = deps.identity ?? localIdentity();
  try {
    if (deps.sandbox === void 0) {
      await connection.request({ type: "auth-remote", sessionId: "auth", ...identity });
    } else {
      await connection.request({ type: "health", sessionId: "auth" });
    }
  } catch (error) {
    connection.close();
    if (error instanceof SwitchboardError) {
      throw error;
    }
    const code = await Promise.race([exited, delay(2e3).then(() => void 0)]);
    const why = errors.trim().split("\n").filter(Boolean).slice(-3).join("; ");
    throw new Error(
      `ssh ${ssh.destination} could not reach the switchboard${code === void 0 || code === null ? "" : ` (exit ${code})`}${why === "" ? "" : `: ${why}`}`
    );
  }
  return connection;
}
__name(connectOverSsh, "connectOverSsh");
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}
__name(delay, "delay");

// src/shared/switchboard-env.ts
var NAMES = /* @__PURE__ */ new Set([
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
var PREFIXES = ["XDG_", "LC_", "TELECLAUDE_", "PIP_", "HF_"];
var EXCLUDED = /* @__PURE__ */ new Set([
  // Set by the switchboard for its own re-launch.
  "TELECLAUDE_DETACHED",
  // A personal access token; models are public.
  "HF_TOKEN"
]);
function switchboardEnv(env = process.env) {
  const out = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === void 0 || EXCLUDED.has(name)) {
      continue;
    }
    if (NAMES.has(name) || PREFIXES.some((prefix) => name.startsWith(prefix))) {
      out[name] = value;
    }
  }
  return out;
}
__name(switchboardEnv, "switchboardEnv");

// src/shared/switchboard-service.ts
import path8 from "node:path";
var SERVICE_MARKER = "written by teleclaude service install";
var PLIST_MARKER_KEY = "TeleclaudeService";
var UNIT_MARKER_KEY = "X-Teleclaude-Service";
var SWITCHBOARD_SERVICE_PREFIX = "switchboard-";
function switchboardServiceName(fileKey) {
  return `${SWITCHBOARD_SERVICE_PREFIX}${fileKey}`;
}
__name(switchboardServiceName, "switchboardServiceName");
function systemdUnitName(name) {
  return `teleclaude-${name}.service`;
}
__name(systemdUnitName, "systemdUnitName");
function systemdUnitPath(home, name) {
  return path8.join(home, ".config", "systemd", "user", systemdUnitName(name));
}
__name(systemdUnitPath, "systemdUnitPath");
function launchdLabel(name) {
  return `com.teleclaude.${name}`;
}
__name(launchdLabel, "launchdLabel");
function launchdPlistPath(home, name) {
  return path8.join(home, "Library", "LaunchAgents", `${launchdLabel(name)}.plist`);
}
__name(launchdPlistPath, "launchdPlistPath");
function hasServiceMarker(text4) {
  return text4.includes(SERVICE_MARKER) || new RegExp(`^\\s*${UNIT_MARKER_KEY}\\s*=`, "m").test(text4) || new RegExp(`<key>\\s*${PLIST_MARKER_KEY}\\s*</key>`).test(text4);
}
__name(hasServiceMarker, "hasServiceMarker");
function switchboardServiceStart(fileKey, host) {
  const name = switchboardServiceName(fileKey);
  if (host.platform === "linux") {
    const text4 = host.readFile(systemdUnitPath(host.home, name));
    return text4 !== void 0 && hasServiceMarker(text4) ? ["systemctl", "--user", "start", systemdUnitName(name)] : void 0;
  }
  if (host.platform === "darwin") {
    const text4 = host.readFile(launchdPlistPath(host.home, name));
    return text4 !== void 0 && hasServiceMarker(text4) ? ["launchctl", "kickstart", `gui/${host.uid}/${launchdLabel(name)}`] : void 0;
  }
  return void 0;
}
__name(switchboardServiceStart, "switchboardServiceStart");

// src/shared/switchboard.ts
async function resolveTarget(projectDir, botName) {
  let config;
  let bot;
  try {
    config = await loadClientConfig();
    bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  } catch (error) {
    throw withNewerBuildNote(error);
  }
  await ensureRuntimeDir();
  return {
    bot,
    paths: targetPaths(bot),
    configWarnings: configWarningsOf(config, bot.name)
  };
}
__name(resolveTarget, "resolveTarget");
function withNewerBuildNote(error, newer = () => newerInstalledBuild(ownSwitchboard(), pluginRoot())) {
  if (!(error instanceof ConfigError)) {
    return error;
  }
  const found = newer();
  return found === void 0 ? error : new ConfigError(`${error.message}; ${newerBuildNote(readBuild(), found.build)}`);
}
__name(withNewerBuildNote, "withNewerBuildNote");
function configWarningsOf(config, botName) {
  return [
    ...warningsFor(config, botName),
    ...[...config.invalidBots ?? []].map(
      ([name, reason]) => `bot "${name}" is set aside, its configuration is invalid: ${reason}`
    )
  ];
}
__name(configWarningsOf, "configWarningsOf");
function targetPaths(bot) {
  const paths = botPaths(bot.fileKey);
  return bot.remote?.socket === void 0 ? paths : { ...paths, socket: bot.remote.socket };
}
__name(targetPaths, "targetPaths");
async function connectToBot(bot, deps = {}) {
  if (bot.remote?.ssh !== void 0) {
    return connectOverSsh(bot.remote.ssh, bot.name, {
      ...deps,
      ...bot.remote.sandbox !== void 0 && { sandbox: bot.remote.sandbox }
    });
  }
  const socket = targetPaths(bot).socket;
  const connection = await SwitchboardConnection.connect(socket);
  if (bot.remote !== void 0 && bot.remote.sandbox === void 0) {
    try {
      await proveUser(connection, socket, deps.relay === true);
    } catch (error) {
      connection.close();
      throw error;
    }
  }
  return connection;
}
__name(connectToBot, "connectToBot");
async function proveUser(connection, socket, relay = false) {
  const sessionId = "auth";
  const { challenge } = await connection.request({ type: "auth-challenge", sessionId });
  if (challenge === void 0) {
    throw new Error("the switchboard sent no challenge");
  }
  const file = await writeProof(socket, challenge.nonce);
  try {
    const { principal } = await connection.request({
      type: "auth-prove",
      sessionId,
      ...relay && { relay: true }
    });
    if (principal === void 0) {
      throw new Error("the switchboard did not say who this is");
    }
    return principal.user;
  } finally {
    await rm2(file, { force: true }).catch(() => void 0);
  }
}
__name(proveUser, "proveUser");
var MAX_INSTRUCTIONS_BYTES = 64 * 1024;
function namedBot(config, name) {
  const invalid = invalidBotError(config, name);
  if (invalid !== void 0) {
    throw invalid;
  }
  const bot = config.bots.get(name);
  if (bot === void 0) {
    throw new ConfigError(
      `no bot "${name}" is configured; configured: ${[...config.bots.keys()].join(", ")}`
    );
  }
  return bot;
}
__name(namedBot, "namedBot");
function switchboardScript() {
  return fileURLToPath2(new URL("./switchboard.mjs", import.meta.url));
}
__name(switchboardScript, "switchboardScript");
function ownSwitchboard() {
  return { script: switchboardScript(), build: readBuild() };
}
__name(ownSwitchboard, "ownSwitchboard");
async function connectOrStartSwitchboard(target) {
  if (target.bot.remote !== void 0) {
    return connectToBot(target.bot);
  }
  const replaced = await stopLegacySidecar(target.bot.name, target.paths).catch(
    (error) => `could not stop the old sidecar of ${target.bot.name}: ${error.message}`
  );
  if (replaced !== void 0) {
    await appendFile2(
      target.paths.log,
      `[teleclaude launcher] ${(/* @__PURE__ */ new Date()).toISOString()} ${replaced}
`,
      { mode: 384 }
    ).catch(() => void 0);
  }
  const useScope = target.bot.switchboardScope && canUseScope();
  const own = ownSwitchboard();
  const start = newerInstalledBuild(own, pluginRoot()) ?? own;
  const serviceStart = switchboardServiceStart(target.bot.fileKey, {
    platform: process.platform,
    home: homedir3(),
    uid: process.getuid?.() ?? 0,
    readFile: /* @__PURE__ */ __name((file) => {
      try {
        return readFileSync4(file, "utf8");
      } catch {
        return void 0;
      }
    }, "readFile")
  });
  return connectOrStart({
    connect: /* @__PURE__ */ __name(() => SwitchboardConnection.connect(target.paths.socket), "connect"),
    command: [process.execPath, "--no-deprecation", start.script, "--bot", target.bot.name],
    logPath: target.paths.log,
    env: switchboardEnv(),
    ...useScope && { scopeUnit: switchboardScopeUnit(target.bot.name) },
    ...start !== own && {
      startNote: `starting the installed build ${buildLabel(start.build)}, newer than this client's ${buildLabel(own.build)}`
    },
    ...serviceStart !== void 0 && { serviceStart }
  });
}
__name(connectOrStartSwitchboard, "connectOrStartSwitchboard");

// src/shared/telemetry/process.ts
import { hostname as hostname2, userInfo as userInfo2 } from "node:os";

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
import { homedir as homedir4 } from "node:os";
import path9 from "node:path";
function defaultTelemetryDir(env = process.env, platform = process.platform, home = homedir4()) {
  if (platform === "darwin") {
    return path9.join(home, "Library", "Logs", "teleclaude", "otel");
  }
  const base = env.XDG_STATE_HOME || path9.join(home, ".local", "state");
  return path9.join(base, "teleclaude", "otel");
}
__name(defaultTelemetryDir, "defaultTelemetryDir");
function safePart(part) {
  return part.replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^\.+/, "_").slice(0, 64) || "_";
}
__name(safePart, "safePart");
function processTracesFilePath(dir, kind, ...parts) {
  return path9.join(dir, `${[kind, ...parts.map(safePart)].join("-")}.traces.jsonl`);
}
__name(processTracesFilePath, "processTracesFilePath");
function tracingSection(sections) {
  return sections.find((section) => section?.traces === true);
}
__name(tracingSection, "tracingSection");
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
__name(fileTracer, "fileTracer");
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
__name(ensurePrivateDir, "ensurePrivateDir");
var RotatingFile = class {
  static {
    __name(this, "RotatingFile");
  }
  #options;
  #size;
  constructor(options) {
    this.#options = options;
    ensurePrivateDir(path9.dirname(options.file));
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
__name(resourceAttributes, "resourceAttributes");

// src/shared/telemetry/http.ts
function portOf(url) {
  if (url.port !== "") {
    return Number(url.port);
  }
  return url.protocol === "https:" ? 443 : url.protocol === "http:" ? 80 : void 0;
}
__name(portOf, "portOf");
function urlOf(input) {
  try {
    return new URL(input instanceof Request ? input.url : String(input));
  } catch {
    return void 0;
  }
}
__name(urlOf, "urlOf");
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
__name(tracedFetch, "tracedFetch");

// src/shared/telemetry/ipc.ts
function requestSpanName(type) {
  return `ipc ${type}`;
}
__name(requestSpanName, "requestSpanName");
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
__name(tracedRequest, "tracedRequest");
function tracedConnection(tracer, connection, options = {}) {
  return {
    request: /* @__PURE__ */ __name((body) => tracedRequest(tracer(), (traced) => connection.request(traced), body), "request"),
    onEvent: /* @__PURE__ */ __name((listener) => {
      connection.onEvent?.((event, trace) => {
        const traces = tracer();
        if (!traces.enabled || options.ownSpans?.has(event.type) === true) {
          listener(event, trace);
          return;
        }
        const span = traces.start(`event ${event.type}`, {
          kind: "consumer",
          parent: parseTraceContext(trace?.traceparent, trace?.tracestate) ?? null,
          attributes: { "teleclaude.event.type": event.type }
        });
        try {
          traces.run(span, () => listener(event, trace));
        } catch (error) {
          const kind = error.name ?? "Error";
          span.setAttribute("error.type", kind);
          span.fail(kind);
          throw error;
        } finally {
          span.end();
        }
      });
    }, "onEvent"),
    onClose: /* @__PURE__ */ __name((listener) => connection.onClose(listener), "onClose"),
    close: /* @__PURE__ */ __name(() => connection.close(), "close")
  };
}
__name(tracedConnection, "tracedConnection");

// src/shared/telemetry/process.ts
function processTracer(options) {
  const host = options.host ?? hostname2();
  const user = options.user ?? userInfo2().username;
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
__name(processTracer, "processTracer");
function traceProcessRequests(tracer) {
  SwitchboardConnection.wrapRequests((send, body) => tracedRequest(tracer(), send, body));
  const fetcher = globalThis.fetch;
  if (typeof fetcher === "function") {
    globalThis.fetch = (input, init) => tracedFetch(tracer(), fetcher)(input, init);
  }
}
__name(traceProcessRequests, "traceProcessRequests");

// src/bridge/bridge.ts
var DEFAULT_RETRY_DELAYS_MS = [250, 1e3, 2e3, 5e3, 1e4];
var REMOTE_RETRY_DELAYS_MS = [250, 1e3, 2e3, 5e3, 1e4, 3e4, 6e4];
async function runBridge(options) {
  const { bot, sessionId, label, emit: emit2, signal } = options;
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  let registeredBefore = false;
  let failures = 0;
  while (!signal?.aborted) {
    let connection;
    try {
      connection = await options.connect();
      const closed = new Promise((resolve) => connection?.onClose(resolve));
      connection.onEvent((event) => emit2({ type: "event", event }));
      await connection.request({ type: "register", sessionId, label });
      emit2({ type: "ready", bot, reconnect: registeredBefore });
      options.onRegistered?.(connection);
      registeredBefore = true;
      failures = 0;
      const aborted = new Promise(
        (resolve) => signal?.addEventListener("abort", () => resolve(), { once: true })
      );
      await Promise.race([closed, aborted]);
      if (signal?.aborted) {
        connection.close();
        return;
      }
      emit2({ type: "switchboard-lost" });
    } catch (error) {
      connection?.close();
      if (failures === 0) {
        emit2({ type: "error", message: error.message });
      }
      failures++;
    }
    const wait = delays[Math.min(failures, delays.length - 1)] ?? 1e3;
    await sleep(wait, signal);
  }
}
__name(runBridge, "runBridge");
function sleep(ms, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });
}
__name(sleep, "sleep");

// src/bridge/budget.ts
import { execFile as execFile3, spawn as spawn2 } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
import { open as open3, readFile as readFile4, rename as rename2, stat as stat3, unlink, writeFile } from "node:fs/promises";
import path10 from "node:path";
import { createInterface } from "node:readline";
var BUDGET_RUN_TIMEOUT_MS = 6e4;
var STALE_LOCK_MS = 2 * BUDGET_RUN_TIMEOUT_MS;
var LOCK_WAIT_MS = 1e3;
var LOCK_WAITS = BUDGET_RUN_TIMEOUT_MS / LOCK_WAIT_MS;
function sleep2(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
__name(sleep2, "sleep");
var BudgetPoller = class {
  static {
    __name(this, "BudgetPoller");
  }
  #options;
  #clock;
  #cache;
  #lock;
  /** Set when the CLI isn't installed: told once, then no more polls. */
  #missing = false;
  constructor(options) {
    this.#options = options;
    this.#clock = options.clock ?? Date.now;
    const account = createHash2("sha256").update(options.account ?? "").digest("hex").slice(0, 12);
    const base = path10.join(options.dir, `budget-${options.source}-${account}`);
    this.#cache = `${base}.json`;
    this.#lock = `${base}.lock`;
  }
  /**
   * The account's budget: the cached reading while it is fresh (another
   * bridge's, or this one's), else a new one. Undefined when the CLI has
   * none (or another bridge is polling and nothing is cached yet).
   *
   * `maxAgeMs`: a reading at most this old, or none (the runner's check of an API's refusal,
   * src/runner/refusals.ts). While another bridge polls, it waits for that poll (up to about a
   * run's time) rather than take an older reading.
   */
  async read(options = {}) {
    if (this.#missing) {
      return void 0;
    }
    const fresh = options.maxAgeMs !== void 0;
    const maxAge = options.maxAgeMs ?? this.#options.everyMs * 0.9;
    for (let waited = 0; ; waited++) {
      const now = this.#clock();
      const cached = await this.#readCache();
      if (cached !== void 0 && now - cached.at < maxAge) {
        return cached.fact;
      }
      if (await this.#takeLock(now)) {
        break;
      }
      if (!fresh) {
        return cached?.fact;
      }
      if (waited >= LOCK_WAITS) {
        this.#options.log(
          `no fresh ${this.#options.source} budget reading: another poll held the lock too long`
        );
        return void 0;
      }
      await (this.#options.sleep ?? sleep2)(LOCK_WAIT_MS);
    }
    try {
      let fact;
      try {
        fact = await this.#poll();
      } catch (error) {
        if (error.code === "ENOENT") {
          this.#missing = true;
          this.#options.log(`no ${this.#options.source} CLI on PATH: the budget is not polled`);
          return void 0;
        }
        this.#options.log(
          `reading the ${this.#options.source} budget failed: ${error.message}`
        );
      }
      await this.#writeCache({ at: this.#clock(), ...fact !== void 0 && { fact } });
      return fact;
    } finally {
      await unlink(this.#lock).catch(() => void 0);
    }
  }
  async #poll() {
    if (this.#options.source === "claude") {
      const run3 = this.#options.runClaude ?? runClaude;
      const output = await run3(
        [
          "-p",
          "--safe-mode",
          "--no-session-persistence",
          "--output-format",
          "stream-json",
          "--verbose",
          "/usage"
        ],
        BUDGET_RUN_TIMEOUT_MS
      );
      return budgetFromUsageOutput(output, this.#clock());
    }
    const result = await readCodexRateLimits(
      this.#options.spawnCodex ?? spawnCodex,
      BUDGET_RUN_TIMEOUT_MS
    );
    return budgetFromCodex(result, this.#clock());
  }
  async #readCache() {
    let text4;
    try {
      text4 = await readFile4(this.#cache, "utf8");
    } catch {
      return void 0;
    }
    try {
      const value = JSON.parse(text4);
      if (typeof value.at !== "number" || !Number.isFinite(value.at)) {
        return void 0;
      }
      return {
        at: value.at,
        ...value.fact !== void 0 && { fact: parseBudgetFact(value.fact) }
      };
    } catch {
      return void 0;
    }
  }
  async #writeCache(entry) {
    const temporary = `${this.#cache}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(entry), { mode: 384 });
      await rename2(temporary, this.#cache);
    } catch (error) {
      this.#options.log(`keeping the budget reading failed: ${error.message}`);
      await unlink(temporary).catch(() => void 0);
    }
  }
  /** Takes the lock, or says another bridge holds it (one left by a dead bridge goes). */
  async #takeLock(now) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const handle = await open3(this.#lock, "wx", 384);
        await handle.close();
        return true;
      } catch (error) {
        if (error.code !== "EEXIST") {
          this.#options.log(`locking the budget poll failed: ${error.message}`);
          return false;
        }
      }
      const info = await stat3(this.#lock).catch(() => void 0);
      if (info !== void 0 && now - info.mtimeMs < STALE_LOCK_MS) {
        return false;
      }
      await unlink(this.#lock).catch(() => void 0);
    }
    return false;
  }
};
var runClaude = /* @__PURE__ */ __name((args, timeoutMs) => new Promise((resolve, reject) => {
  execFile3(
    "claude",
    args,
    { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
    (error, stdout) => {
      if (error !== null) {
        reject(
          Object.assign(new Error(`claude /usage: ${error.message.split("\n")[0]}`), {
            code: error.code
          })
        );
        return;
      }
      resolve(stdout);
    }
  );
}), "runClaude");
function spawnCodex(env) {
  const child = spawn2("codex", ["app-server"], {
    stdio: ["pipe", "pipe", "ignore"],
    ...env !== void 0 && { env },
    windowsHide: true
  });
  let exited = false;
  const exitListeners = [];
  const exit = /* @__PURE__ */ __name((error) => {
    if (exited) {
      return;
    }
    exited = true;
    for (const listener of exitListeners) {
      listener(error);
    }
  }, "exit");
  child.once("error", (error) => exit(error));
  child.once("exit", () => exit());
  child.stdin?.on("error", () => void 0);
  const lines = child.stdout === null ? void 0 : createInterface({ input: child.stdout });
  return {
    write: /* @__PURE__ */ __name((line) => {
      child.stdin?.write(`${line}
`);
    }, "write"),
    onLine: /* @__PURE__ */ __name((listener) => {
      lines?.on("line", listener);
    }, "onLine"),
    onExit: /* @__PURE__ */ __name((listener) => {
      exitListeners.push(listener);
    }, "onExit"),
    kill: /* @__PURE__ */ __name(() => {
      child.kill();
    }, "kill")
  };
}
__name(spawnCodex, "spawnCodex");
function readCodexRateLimits(start, timeoutMs) {
  return new Promise((resolve, reject) => {
    const codex = start();
    let done = false;
    const finish = /* @__PURE__ */ __name((error, result) => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      codex.kill();
      if (error !== void 0) {
        reject(error);
      } else {
        resolve(result);
      }
    }, "finish");
    const timer = setTimeout(
      () => finish(new Error("codex app-server did not answer in time")),
      timeoutMs
    );
    timer.unref?.();
    codex.onExit(
      (error) => finish(
        Object.assign(
          new Error(`codex app-server ended${error === void 0 ? "" : `: ${error.message}`}`),
          { code: error?.code }
        )
      )
    );
    codex.onLine((line) => {
      let message;
      try {
        const value = JSON.parse(line);
        if (value === null || typeof value !== "object" || Array.isArray(value)) {
          return;
        }
        message = value;
      } catch {
        return;
      }
      if (message.id === 0) {
        if (message.error !== void 0) {
          finish(new Error(`codex app-server refused initialize: ${errorText(message.error)}`));
          return;
        }
        codex.write(JSON.stringify({ method: "initialized" }));
        codex.write(JSON.stringify({ id: 1, method: "account/rateLimits/read" }));
      } else if (message.id === 1) {
        if (message.error !== void 0) {
          finish(new Error(`codex app-server: ${errorText(message.error)}`));
          return;
        }
        finish(void 0, message.result);
      }
    });
    codex.write(
      JSON.stringify({
        id: 0,
        method: "initialize",
        params: { clientInfo: { name: "teleclaude", version: "1" } }
      })
    );
  });
}
__name(readCodexRateLimits, "readCodexRateLimits");
function errorText(error) {
  if (error !== null && typeof error === "object" && "message" in error) {
    return String(error.message).slice(0, 200);
  }
  return "an error";
}
__name(errorText, "errorText");
function budgetSourceOf(env) {
  if ((env.ANTHROPIC_API_KEY ?? "") !== "" || (env.ANTHROPIC_BASE_URL ?? "") !== "") {
    return void 0;
  }
  if ((env.TELECLAUDE_PLAN ?? "") !== "" || (env.CLAUDE_CODE_OAUTH_TOKEN ?? "") !== "") {
    return void 0;
  }
  return "claude";
}
__name(budgetSourceOf, "budgetSourceOf");
function budgetAccountOf(source, env) {
  return (source === "codex" ? env.CODEX_HOME : env.CLAUDE_CONFIG_DIR) ?? "";
}
__name(budgetAccountOf, "budgetAccountOf");

// src/bridge/facts.ts
var FactsReporter = class {
  static {
    __name(this, "FactsReporter");
  }
  #options;
  #clock;
  #stop = new AbortController();
  #send;
  #load;
  #disk;
  #dirSize;
  #budget;
  #readingBudget = false;
  #timers = [];
  #counting = false;
  /** The last measuring failure logged, so a lasting one is logged once. */
  #lastFailure;
  constructor(options) {
    this.#options = options;
    this.#clock = options.clock ?? Date.now;
    this.#send = options.send;
  }
  /** The latest facts, as they would be sent. */
  get facts() {
    return {
      ...this.#load !== void 0 && { load: this.#load },
      ...this.#disk !== void 0 && { disk: this.#disk },
      ...this.#dirSize !== void 0 && { dirSize: this.#dirSize },
      ...this.#budget !== void 0 && { budget: this.#budget }
    };
  }
  /** Starts measuring: everything now, then on the intervals. */
  start() {
    void this.#measureQuick().then(() => this.#report());
    void this.#countDir();
    this.#every(this.#options.everyMs, async () => {
      await this.#measureQuick();
      await this.#report();
    });
    this.#every(this.#options.dirSizeEveryMs, () => this.#countDir());
    if (this.#options.measure.budget !== void 0) {
      void this.#readBudget();
      this.#every(this.#options.budgetEveryMs ?? 15 * 60 * 1e3, () => this.#readBudget());
    }
  }
  stop() {
    this.#stop.abort();
    for (const timer of this.#timers) {
      clearInterval(timer);
    }
    this.#timers = [];
  }
  /** The bridge (re)registered: sends what it has over the new connection. */
  async connected(send) {
    this.#send = send;
    await this.#report();
  }
  /** The session attached: measures the quick facts (and the budget) afresh and reports them. */
  async attached() {
    await this.#measureQuick();
    await this.#report();
    await this.#readBudget();
  }
  #every(ms, run3) {
    const timer = setInterval(() => void run3(), ms);
    timer.unref?.();
    this.#timers.push(timer);
  }
  async #measureQuick() {
    const now = this.#clock();
    try {
      this.#load = this.#options.measure.load(now);
    } catch (error) {
      this.#failed(`the load could not be read: ${error.message}`);
    }
    try {
      this.#disk = await this.#options.measure.disk(now);
    } catch (error) {
      this.#failed(`the free disk could not be read: ${error.message}`);
    }
  }
  async #countDir() {
    if (this.#counting || this.#stop.signal.aborted) {
      return;
    }
    this.#counting = true;
    try {
      const result = await this.#options.measure.dirSize(this.#stop.signal);
      if (this.#stop.signal.aborted) {
        return;
      }
      if (result.timedOut || result.unreadable > 0) {
        this.#options.log(
          `the session directory's size is a lower bound: ${[
            result.timedOut ? "the count ran out of time" : void 0,
            result.unreadable > 0 ? `${result.unreadable} entries could not be read` : void 0
          ].filter((part) => part !== void 0).join(", ")}`
        );
      }
      this.#dirSize = { bytes: result.bytes, complete: result.complete, at: result.at };
      await this.#report();
    } catch (error) {
      this.#failed(`the session directory could not be measured: ${error.message}`);
    } finally {
      this.#counting = false;
    }
  }
  /** Reads the budget (a cached reading while it is fresh) and reports it when it changed. */
  async #readBudget() {
    const read = this.#options.measure.budget;
    if (read === void 0 || this.#readingBudget || this.#stop.signal.aborted) {
      return;
    }
    this.#readingBudget = true;
    try {
      const budget = await read();
      if (budget === void 0 || this.#stop.signal.aborted) {
        return;
      }
      const changed = JSON.stringify(budget) !== JSON.stringify(this.#budget);
      this.#budget = budget;
      if (changed) {
        await this.#report();
      }
    } catch (error) {
      this.#failed(`the budget could not be read: ${error.message}`);
    } finally {
      this.#readingBudget = false;
    }
  }
  async #report() {
    const facts = this.facts;
    if (this.#send === void 0 || Object.keys(facts).length === 0) {
      return;
    }
    try {
      await this.#send(facts);
    } catch (error) {
      this.#failed(`the facts could not be reported: ${error.message}`);
    }
  }
  #failed(line) {
    if (line !== this.#lastFailure) {
      this.#lastFailure = line;
      this.#options.log(line);
    }
  }
};

// src/shared/telemetry/jsonrpc.ts
function messageOf(line) {
  try {
    const value = JSON.parse(line);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : void 0;
  } catch {
    return void 0;
  }
}
__name(messageOf, "messageOf");
function idKey(id) {
  return typeof id === "number" || typeof id === "string" ? `${typeof id}:${id}` : void 0;
}
__name(idKey, "idKey");
function codeOf(error) {
  const code = error?.code;
  if (typeof code === "number" && Number.isInteger(code)) {
    return String(code);
  }
  return typeof code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(code) ? code : void 0;
}
__name(codeOf, "codeOf");
var MAX_METHODS = 32;
function tracedLineProcess(tracer, start, name) {
  if (!tracer.enabled) {
    return start;
  }
  return (...args) => {
    const child = start(...args);
    const span = tracer.start(name, {
      kind: "client",
      attributes: { "rpc.system": "jsonrpc", "teleclaude.process": name }
    });
    const pending = /* @__PURE__ */ new Map();
    const methods = /* @__PURE__ */ new Set();
    let requests = 0;
    let ended = false;
    const lineListeners = [];
    const exitListeners = [];
    const end = /* @__PURE__ */ __name((outcome, error) => {
      if (ended) {
        return;
      }
      ended = true;
      for (const request of pending.values()) {
        request.setAttributes({ "teleclaude.outcome": "ended", "error.type": "ended" });
        request.fail("ended");
        request.end();
      }
      pending.clear();
      span.setAttributes({
        "rpc.methods": [...methods].join(","),
        "teleclaude.requests": requests,
        "teleclaude.outcome": outcome
      });
      if (error !== void 0) {
        span.setAttribute("error.type", error);
        span.fail(error);
      }
      span.end();
    }, "end");
    child.onLine((line) => {
      const message = messageOf(line);
      const key = message === void 0 ? void 0 : idKey(message.id);
      const request = key === void 0 ? void 0 : pending.get(key);
      if (message !== void 0 && key !== void 0 && request !== void 0) {
        pending.delete(key);
        if (message.error !== void 0) {
          const code = codeOf(message.error) ?? "error";
          request.setAttributes({
            "teleclaude.outcome": "error",
            "error.type": code,
            ...code !== "error" && { "rpc.jsonrpc.error_code": Number(code) }
          });
          request.fail(code);
        } else {
          request.setAttribute("teleclaude.outcome", "ok");
        }
        request.end();
      }
      for (const listener of lineListeners) {
        listener(line);
      }
    });
    child.onExit((error) => {
      const code = error === void 0 ? void 0 : codeOf(error) ?? error.name ?? "Error";
      end(code === void 0 ? "exited" : "failed", code);
      for (const listener of exitListeners) {
        listener(error);
      }
    });
    return {
      write: /* @__PURE__ */ __name((line) => {
        const message = messageOf(line);
        const method = typeof message?.method === "string" ? message.method.slice(0, 80) : void 0;
        const key = message === void 0 ? void 0 : idKey(message.id);
        if (method !== void 0 && !ended) {
          if (methods.size < MAX_METHODS) {
            methods.add(method);
          }
          if (key !== void 0) {
            requests += 1;
            pending.get(key)?.end();
            pending.set(
              key,
              tracer.start(method, {
                kind: "client",
                parent: span,
                attributes: {
                  "rpc.system": "jsonrpc",
                  "rpc.method": method,
                  "rpc.jsonrpc.request_id": String(message?.id)
                }
              })
            );
          }
        }
        child.write(line);
      }, "write"),
      onLine: /* @__PURE__ */ __name((listener) => {
        lineListeners.push(listener);
      }, "onLine"),
      onExit: /* @__PURE__ */ __name((listener) => {
        exitListeners.push(listener);
      }, "onExit"),
      kill: /* @__PURE__ */ __name(() => {
        end("done");
        child.kill();
      }, "kill")
    };
  };
}
__name(tracedLineProcess, "tracedLineProcess");

// src/bridge/traces.ts
function bridgeTracer(options) {
  return processTracer({
    telemetry: tracingSection([options.telemetry]),
    file: /* @__PURE__ */ __name((dir) => processTracesFilePath(dir, "bridge", options.bot, options.session), "file"),
    service: "bridge",
    version: options.version,
    attributes: { "teleclaude.bot": options.bot, "teleclaude.session": options.session },
    warn: options.warn,
    ...options.env !== void 0 && { env: options.env },
    ...options.host !== void 0 && { host: options.host },
    ...options.user !== void 0 && { user: options.user },
    ...options.pid !== void 0 && { pid: options.pid }
  });
}
__name(bridgeTracer, "bridgeTracer");
function tracedBridgeConnection(tracer, connection) {
  return tracedConnection(tracer, connection);
}
__name(tracedBridgeConnection, "tracedBridgeConnection");
function budgetTracing(tracer) {
  if (tracer === void 0) {
    return {};
  }
  return {
    spawnCodex: /* @__PURE__ */ __name(() => tracedLineProcess(tracer(), () => spawnCodex(), "codex app-server")(), "spawnCodex"),
    runClaude: /* @__PURE__ */ __name((args, timeoutMs) => tracedClaudeRun(tracer(), runClaude)(args, timeoutMs), "runClaude")
  };
}
__name(budgetTracing, "budgetTracing");
function tracedClaudeRun(tracer, run3) {
  if (!tracer.enabled) {
    return run3;
  }
  return async (args, timeoutMs) => {
    const last = args.at(-1) ?? "";
    const command = /^\/[a-z-]{1,30}$/.test(last) ? last : void 0;
    const span = tracer.start(command === void 0 ? "claude" : `claude ${command}`, {
      kind: "client",
      attributes: { "process.executable.name": "claude", "teleclaude.command": command }
    });
    try {
      const output = await tracer.run(span, () => run3(args, timeoutMs));
      span.setAttribute("teleclaude.outcome", "ok");
      return output;
    } catch (error) {
      const code = error.code;
      const kind = typeof code === "number" || typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code) ? String(code) : "failed";
      span.setAttributes({ "teleclaude.outcome": "failed", "error.type": kind });
      span.fail(kind);
      throw error;
    } finally {
      span.end();
    }
  };
}
__name(tracedClaudeRun, "tracedClaudeRun");

// src/bridge/main.ts
function installedAt(script) {
  try {
    return { ownInstalledAt: statSync3(script).mtimeMs };
  } catch {
    return {};
  }
}
__name(installedAt, "installedAt");
var { values } = parseArgs({
  options: {
    session: { type: "string" },
    label: { type: "string" },
    project: { type: "string" },
    bot: { type: "string" }
  }
});
var emit = /* @__PURE__ */ __name((output) => {
  process.stdout.write(encode(output));
}, "emit");
async function main() {
  const sessionId = values.session;
  if (!sessionId) {
    emit({ type: "error", message: "bridge: --session is required" });
    return 2;
  }
  const target = await resolveTarget(values.project, values.bot);
  const remote = target.bot.remote !== void 0;
  emit({ type: "target", bot: target.bot.name, remote });
  const controller = new AbortController();
  process.once("SIGTERM", () => controller.abort());
  process.once("SIGINT", () => controller.abort());
  const parent = process.ppid;
  setInterval(() => {
    if (process.ppid !== parent) {
      controller.abort();
    }
  }, 2e3).unref();
  const log = /* @__PURE__ */ __name((line) => {
    process.stderr.write(`teleclaude bridge (${target.bot.name}): ${line}
`);
  }, "log");
  const tracer = bridgeTracer({
    telemetry: target.bot.telemetry,
    bot: target.bot.fileKey,
    session: sessionId,
    version: readBuild().version,
    warn: log
  });
  traceProcessRequests(() => tracer);
  const upgrader = new SwitchboardUpgrader({
    own: readBuild(),
    ...installedAt(switchboardScript()),
    status: /* @__PURE__ */ __name(async () => {
      const connection = await SwitchboardConnection.connect(target.paths.socket);
      try {
        const reply = await connection.request({ type: "status", sessionId });
        if (reply.status === void 0) {
          throw new Error("the switchboard sent no status");
        }
        return reply.status;
      } finally {
        connection.close();
      }
    }, "status"),
    restart: /* @__PURE__ */ __name(async (reason) => {
      await restartSwitchboard(target.paths, { sessionId, reason });
    }, "restart"),
    // The config as it reads now, which the switchboard started next reads.
    cannotStart: /* @__PURE__ */ __name(async () => {
      try {
        await resolveTarget(values.project, target.bot.name);
        return void 0;
      } catch (error) {
        return error.message;
      }
    }, "cannotStart"),
    log: /* @__PURE__ */ __name((line) => process.stderr.write(`teleclaude bridge (${target.bot.name}): ${line}
`), "log")
  });
  const factsConfig = target.bot.facts ?? DEFAULT_FACTS;
  const directory = values.project || process.cwd();
  const budgetSource = budgetSourceOf(process.env);
  const budgetDir = budgetSource === void 0 ? void 0 : await ensureRuntimeDir().catch((error) => {
    log(`the budget is not polled: ${error.message}`);
    return void 0;
  });
  const budget = budgetSource === void 0 || budgetDir === void 0 ? void 0 : new BudgetPoller({
    source: budgetSource,
    dir: budgetDir,
    account: budgetAccountOf(budgetSource, process.env),
    everyMs: factsConfig.budgetEveryMs,
    log,
    ...budgetTracing(() => tracer)
  });
  const facts = new FactsReporter({
    everyMs: factsConfig.everyMs,
    dirSizeEveryMs: factsConfig.dirSizeEveryMs,
    budgetEveryMs: factsConfig.budgetEveryMs,
    measure: {
      load: measureLoad,
      disk: /* @__PURE__ */ __name((now) => measureDisk(directory, now), "disk"),
      dirSize: /* @__PURE__ */ __name((signal) => measureDirSize(directory, { budgetMs: factsConfig.dirSizeBudgetMs, signal }), "dirSize"),
      ...budget !== void 0 && { budget: /* @__PURE__ */ __name(() => budget.read(), "budget") }
    },
    log
  });
  facts.start();
  await runBridge({
    bot: target.bot.name,
    sessionId,
    label: values.label || sessionId,
    onRegistered: /* @__PURE__ */ __name((connection) => {
      void facts.connected(async (measured) => {
        await connection.request({ type: "session-facts", sessionId, facts: measured });
      });
    }, "onRegistered"),
    connect: /* @__PURE__ */ __name(async () => {
      const connection = await connectOrStartSwitchboard(target);
      if (target.bot.remote !== void 0) {
        return tracedBridgeConnection(() => tracer, connection);
      }
      const outcome = await upgrader.check().catch((error) => {
        connection.close();
        throw error;
      });
      if (outcome !== "restarted") {
        return tracedBridgeConnection(() => tracer, connection);
      }
      connection.close();
      return tracedBridgeConnection(() => tracer, await connectOrStartSwitchboard(target));
    }, "connect"),
    emit: /* @__PURE__ */ __name((output) => {
      emit(output);
      if (output.type === "event" && output.event.type === "attached") {
        void facts.attached();
      }
    }, "emit"),
    ...remote && { retryDelaysMs: REMOTE_RETRY_DELAYS_MS },
    signal: controller.signal
  });
  facts.stop();
  upgrader.stop();
  return 0;
}
__name(main, "main");
main().then(
  (code) => exitFlushed(code),
  (error) => {
    emit({ type: "error", message: error.message });
    return exitFlushed(1);
  }
);
//# sourceMappingURL=bridge.mjs.map
