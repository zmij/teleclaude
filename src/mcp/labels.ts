/** How a bot is named to the model: `@name`, or a test bot's `test:name` as it is. */
export function botLabel(bot: string): string {
  return bot.includes(":") ? bot : `@${bot}`;
}
