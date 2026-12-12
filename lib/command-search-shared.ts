export const COMMAND_QUERY_LIMIT = 80;

export type CommandResultKind = "person" | "media" | "playlist" | "tag";

export interface CommandResult {
  kind: CommandResultKind;
  label: string;
  href: string;
  image: string | null;
  detail?: string;
}
