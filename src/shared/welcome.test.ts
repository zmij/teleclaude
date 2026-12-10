import { describe, expect, it } from "vitest";
import { renderWelcome, unknownPlaceholders, type WelcomeValues } from "./welcome.js";

const values: WelcomeValues = {
  name: "Eve Smith",
  first_name: "Eve",
  last_name: "Smith",
  username: "@eve",
  group: "Teleclaude Git",
  added_by: "",
  link_name: "",
};

describe("renderWelcome", () => {
  it("fills placeholders in plain text", () => {
    expect(renderWelcome("Hi {first_name}, welcome to {group}!", undefined, values)).toEqual({
      text: "Hi Eve, welcome to Teleclaude Git!",
      entities: [],
    });
  });

  it("keeps formatting around values and shifts entities after them", () => {
    const rendered = renderWelcome("Hi **{name}**, see _rules_", "markdown", values);
    expect(rendered.text).toBe("Hi Eve Smith, see rules");
    expect(rendered.entities).toEqual([
      { type: "bold", offset: 3, length: 9 },
      { type: "italic", offset: 18, length: 5 },
    ]);
  });

  it("never lets a value add formatting or markup", () => {
    const sneaky = { ...values, first_name: "**<b>x</b>** [y](https://evil.example)" };
    const markdown = renderWelcome("Hi {first_name}", "markdown", sneaky);
    expect(markdown.text).toBe("Hi **<b>x</b>** [y](https://evil.example)");
    expect(markdown.entities).toEqual([]);
    const html = renderWelcome("<b>Hi</b> {first_name}", "html", sneaky);
    expect(html.text).toBe("Hi **<b>x</b>** [y](https://evil.example)");
    expect(html.entities).toEqual([{ type: "bold", offset: 0, length: 2 }]);
  });

  it("leaves unknown braces alone, and reports them", () => {
    expect(renderWelcome("{nope} {name}", undefined, values).text).toBe("{nope} Eve Smith");
    expect(unknownPlaceholders("{nope} {name} {x}")).toEqual(["nope", "x"]);
  });
});
