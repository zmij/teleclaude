import { existsSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type {
  FolderProvider,
  WrapperExtensionDefinition,
  WrapperExtensionSdk,
} from "../wrapper-sdk/index.js";
import { BusyFolders } from "./busy.js";
import { WrapperExtensions, type WrapperExtensionsDeps } from "./extensions.js";
import { WRAPPER_PARTS } from "./parts.js";

const facts = {
  name: "front",
  folder: "/work/front",
  root: "/work/spawns",
  host: "box",
  user: "me",
};

function provider(claims?: FolderProvider["claims"]): FolderProvider {
  return {
    kind: "worktree",
    offer: async () => undefined,
    list: async () => ({ items: [], more: false }),
    resolve: async () => ({ error: "no" }),
    prepare: async () => {
      throw new Error("no");
    },
    state: async () => "clean",
    remove: async () => {},
    ...(claims !== undefined && { claims }),
  };
}

function deps(
  parts: WrapperExtensionDefinition<unknown>[],
  sections: Record<string, unknown>,
): WrapperExtensionsDeps & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    parts,
    sections: new Map(
      Object.entries(sections).map(([name, value]) => [
        name,
        { value, where: `.teleclaude.yaml: extensions.${name}`, baseDir: "/work/front" },
      ]),
    ),
    wrapper: facts,
    busy: () => [{ name: "front", folder: "/work/front" }],
    log: (line) => lines.push(line),
    debug: () => {},
  };
}

describe("WrapperExtensions", () => {
  it("activates only the parts the config has sections for, with their config and the wrapper's facts", async () => {
    let seen: WrapperExtensionSdk<{ checked: unknown }> | undefined;
    const used: WrapperExtensionDefinition<{ checked: unknown }> = {
      name: "used",
      version: 3,
      parseConfig: (section, at) => ({ checked: [section, at.where, at.baseDir] }),
      activate: (sdk) => {
        seen = sdk;
        sdk.log.info("x.started", "up", { n: 1 });
        sdk.folders.provide(provider());
      },
    };
    let unusedRan = false;
    const unused: WrapperExtensionDefinition<unknown> = {
      name: "unused",
      version: 1,
      activate: () => {
        unusedRan = true;
      },
    };
    const d = deps([used as WrapperExtensionDefinition<unknown>, unused], { used: { a: 1 } });
    const extensions = await WrapperExtensions.start(d);
    expect(unusedRan).toBe(false);
    expect(extensions.list()).toEqual([{ name: "used", version: 3 }]);
    expect(seen?.config).toEqual({
      checked: [{ a: 1 }, ".teleclaude.yaml: extensions.used", "/work/front"],
    });
    expect(seen?.wrapper).toEqual(facts);
    expect(seen?.busy()).toEqual([{ name: "front", folder: "/work/front" }]);
    expect(d.lines).toContain("used: up (n=1)");
    expect(extensions.provider("used")?.kind).toBe("worktree");
    expect(extensions.provider("unused")).toBeUndefined();
  });

  it("turns off only the part whose section is wrong, or that is unknown, and says why", async () => {
    const strict: WrapperExtensionDefinition<unknown> = {
      name: "strict",
      version: 1,
      parseConfig: () => {
        throw new Error(".teleclaude.yaml: extensions.strict: repo must be owner/name");
      },
      activate: () => {},
    };
    const fine: WrapperExtensionDefinition<unknown> = {
      name: "fine",
      version: 1,
      activate: () => {},
    };
    const d = deps([strict, fine], { strict: {}, fine: {}, nowhere: {} });
    const extensions = await WrapperExtensions.start(d);
    expect(extensions.list()).toEqual([{ name: "fine", version: 1 }]);
    expect([...extensions.failed.keys()]).toEqual(["strict", "nowhere"]);
    expect(d.lines).toEqual(
      expect.arrayContaining([
        "extension strict is off: .teleclaude.yaml: extensions.strict: repo must be owner/name",
        "extension nowhere is off: no extension named nowhere has a part for the wrapper",
      ]),
    );
  });

  it("asks the providers that judge root folders, and passes a claim on", async () => {
    const claiming: WrapperExtensionDefinition<unknown> = {
      name: "claiming",
      version: 1,
      activate: (sdk) =>
        sdk.folders.provide(
          provider(async (folder) =>
            folder === "/work/spawns/git" ? { root: folder } : undefined,
          ),
        ),
    };
    const extensions = await WrapperExtensions.start(deps([claiming], { claiming: null }));
    expect(await extensions.claim("/work/spawns/git")).toMatchObject({
      kept: { root: "/work/spawns/git" },
    });
    expect(await extensions.claim("/work/spawns/plain")).toBeUndefined();
  });

  it("bundles a part for every extensions/<name>/wrapper.ts, and only those", () => {
    const folders = readdirSync("extensions", { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(`extensions/${entry.name}/wrapper.ts`))
      .map((entry) => entry.name)
      .sort();
    expect(WRAPPER_PARTS.map((part) => part.name).sort()).toEqual(folders);
    expect(folders).toContain("github");
  });
});

describe("BusyFolders", () => {
  it("reports its own sessions' folders, and tells the others' apart", () => {
    const busy = new BusyFolders("inst-1", "front");
    busy.set("front", "/work/front");
    busy.set("fix-ci", "/work/spawns/fix-ci");
    expect(busy.report()).toEqual({
      instance: "inst-1",
      wrapper: "front",
      seq: 2,
      folders: [
        { name: "front", folder: "/work/front" },
        { name: "fix-ci", folder: "/work/spawns/fix-ci" },
      ],
    });
    busy.setOthers([{ name: "review", folder: "/work/wt/review", wrapper: "back" }]);
    expect(busy.entries()).toContainEqual({
      name: "review",
      folder: "/work/wt/review",
      wrapper: "back",
    });
    expect(busy.elsewhere("/work/wt/review")).toBe("review (back)");
    // Its own sessions are not "elsewhere".
    expect(busy.elsewhere("/work/front")).toBeUndefined();
    expect(busy.delete("fix-ci")).toBe(true);
    expect(busy.delete("fix-ci")).toBe(false);
    expect(busy.report().seq).toBe(3);
  });
});
