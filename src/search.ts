export interface SearchOptions {
  caseSensitive: boolean;
  regex: boolean;
  searchEdges: boolean;
  searchGroups: boolean;
}

export interface SearchTarget {
  id: string;
  kind: "node" | "edge";
  label: string;
  text: string;
}

export interface SearchMatch extends SearchTarget {
  start: number;
  end: number;
  occurrence?: number | undefined;
  captures?: Array<string | undefined> | undefined;
  namedCaptures?: Record<string, string | undefined> | undefined;
}

function isShortcut(event: KeyboardEvent, key: string): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === key
  );
}

export function isSearchShortcut(event: KeyboardEvent): boolean {
  return isShortcut(event, "f");
}

export function isReplaceShortcut(event: KeyboardEvent): boolean {
  return isShortcut(event, "h");
}

export const DEFAULT_SEARCH_OPTIONS: SearchOptions = {
  caseSensitive: false,
  regex: false,
  searchEdges: true,
  searchGroups: true,
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function createSearchExpression(
  query: string,
  options: Pick<SearchOptions, "caseSensitive" | "regex">,
): RegExp {
  const source = options.regex ? query : escapeRegex(query);
  return new RegExp(source, options.caseSensitive ? "g" : "giu");
}

export function findMatches(
  query: string,
  targets: SearchTarget[],
  options: SearchOptions,
  maximumMatches = Number.POSITIVE_INFINITY,
): SearchMatch[] {
  if (!query) return [];

  const expression = createSearchExpression(query, options);
  const matches: SearchMatch[] = [];

  for (const target of targets) {
    expression.lastIndex = 0;
    let occurrence = 0;
    for (const match of target.text.matchAll(expression)) {
      const matchText = match[0];
      const start = match.index;
      if (matchText.length === 0 || start === undefined) continue;
      matches.push({
        ...target,
        start,
        end: start + matchText.length,
        occurrence,
        captures: options.regex ? Array.from(match).slice(1) : undefined,
        namedCaptures: options.regex ? match.groups : undefined,
      });
      occurrence += 1;
      if (matches.length >= maximumMatches) return matches;
    }
  }

  return matches;
}

export function getReplacementText(
  match: SearchMatch,
  replacement: string,
  regex: boolean,
): string {
  if (!regex) return replacement;

  const captures = match.captures ?? [];
  const prefix = match.text.slice(0, match.start);
  const suffix = match.text.slice(match.end);
  const matchedText = match.text.slice(match.start, match.end);
  return replacement.replace(
    /\$(\$|&|`|'|\d{1,2}|<[^>]+>)/g,
    (token: string, directive: string) => {
      if (directive === "$") return "$";
      if (directive === "&") return matchedText;
      if (directive === "`") return prefix;
      if (directive === "'") return suffix;
      if (directive.startsWith("<")) {
        if (!match.namedCaptures) return token;
        return match.namedCaptures[directive.slice(1, -1)] ?? "";
      }

      const captureIndex = Number.parseInt(directive, 10);
      if (captureIndex > 0 && captureIndex <= captures.length) {
        return captures[captureIndex - 1] ?? "";
      }
      if (directive.length === 2 && captures.length >= Number(directive[0])) {
        return `${captures[Number(directive[0]) - 1] ?? ""}${directive[1]}`;
      }
      return token;
    },
  );
}

export function getMatchCountLabel(count: number): string {
  return `${count} ${count === 1 ? "match" : "matches"}`;
}
