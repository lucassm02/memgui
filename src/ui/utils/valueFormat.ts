import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { xml } from "@codemirror/lang-xml";

export const VALUE_FORMATS = [
  "TEXT",
  "JSON",
  "HTML",
  "XML",
  "JavaScript"
] as const;

export type ValueFormat = (typeof VALUE_FORMATS)[number];

export const formatExtensions = (format: ValueFormat) => {
  switch (format) {
    case "HTML":
      return [html()];
    case "XML":
      return [xml()];
    case "JavaScript":
      return [javascript()];
    case "JSON":
      return [json()];
    default:
      return [];
  }
};

export const isJson = (value: string) => {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
};

export const detectFormat = (value: string): ValueFormat => {
  const start = value.trimStart();
  if (/^[[{]/.test(start) && isJson(value)) return "JSON";
  if (/^<(!doctype html|html)/i.test(start)) return "HTML";
  if (/^<[?a-z]/i.test(start)) return "XML";
  return "TEXT";
};

/** The backend replaces the bytes that are not text, so saving would lose them. */
export const isBinary = (value: string) => value.includes("\uFFFD");

/**
 * Indents valid JSON by changing only the space between tokens. Parsing and
 * writing it again would round big numbers and drop repeated keys.
 */
export const prettyJson = (value: string) => {
  const tokens = value.match(/"(?:\\.|[^"\\])*"|[[\]{},:]|[^\s[\]{},:"]+/g);
  let depth = 0;
  let output = "";
  (tokens ?? []).forEach((token, index, all) => {
    const line = () => `\n${"  ".repeat(depth)}`;
    if (token === "{" || token === "[") {
      depth += 1;
      const isEmpty = all[index + 1] === "}" || all[index + 1] === "]";
      output += isEmpty ? token : token + line();
    } else if (token === "}" || token === "]") {
      depth -= 1;
      const isEmpty = all[index - 1] === "{" || all[index - 1] === "[";
      output += isEmpty ? token : line() + token;
    } else if (token === ",") {
      output += token + line();
    } else {
      output += token === ":" ? ": " : token;
    }
  });
  return output;
};
