import { describe, expect, it } from "vitest";
import {
  SERVICE_MARKER,
  switchboardServiceName,
  switchboardServiceStart,
} from "./switchboard-service.js";

describe("starting a bot's switchboard through its service", () => {
  const unit = "/home/alice/.config/systemd/user/teleclaude-switchboard-test.tbot.service";
  const plist = "/Users/alice/Library/LaunchAgents/com.teleclaude.switchboard-mybot.plist";
  const host = (platform: NodeJS.Platform, files: Record<string, string>) => ({
    platform,
    home: platform === "darwin" ? "/Users/alice" : "/home/alice",
    uid: 501,
    readFile: (file: string) => files[file],
  });

  it("names the service by the bot's file key", () => {
    expect(switchboardServiceName("mybot")).toBe("switchboard-mybot");
    expect(switchboardServiceName("test.tbot")).toBe("switchboard-test.tbot");
  });

  it("starts the unit or the agent when one of ours is installed", () => {
    expect(
      switchboardServiceStart("test.tbot", host("linux", { [unit]: `# ${SERVICE_MARKER}\n` })),
    ).toEqual(["systemctl", "--user", "start", "teleclaude-switchboard-test.tbot.service"]);
    expect(
      switchboardServiceStart(
        "test.tbot",
        host("linux", { [unit]: "[Unit]\nX-Teleclaude-Service=switchboard-test.tbot\n" }),
      ),
    ).toEqual(["systemctl", "--user", "start", "teleclaude-switchboard-test.tbot.service"]);
    expect(
      switchboardServiceStart(
        "mybot",
        host("darwin", { [plist]: "<key>TeleclaudeService</key>\n<true/>" }),
      ),
    ).toEqual(["launchctl", "kickstart", "gui/501/com.teleclaude.switchboard-mybot"]);
  });

  it("starts nothing without one, for a file that isn't ours, or elsewhere", () => {
    expect(switchboardServiceStart("test.tbot", host("linux", {}))).toBeUndefined();
    expect(
      switchboardServiceStart("test.tbot", host("linux", { [unit]: "[Service]\n" })),
    ).toBeUndefined();
    expect(
      switchboardServiceStart("mybot", host("freebsd", { [unit]: SERVICE_MARKER })),
    ).toBeUndefined();
  });
});
