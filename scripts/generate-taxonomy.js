#!/usr/bin/env node
// scripts/generate-taxonomy.js
//
// Collect tags / categories from posts and changelog entries and generate or
// update the taxonomy template files in taxonomy/<lang>.json.
//
// - Existing non-empty translations are never overwritten.
// - Existing keys that no longer appear in posts/changelog are kept.
// - New keys are added with an empty string value ("untranslated"); the site
//   build ignores empty values and falls back to the original text.
//
// Usage:
//   node scripts/generate-taxonomy.js
//   node scripts/generate-taxonomy.js --lang zh_CN --lang en
//   node scripts/generate-taxonomy.js --lang zh_CN,en
//   node scripts/generate-taxonomy.js --posts ./posts --out ./taxonomy

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Keep in sync with src/i18n/lang-core.ts (supportedLanguages). */
const SUPPORTED_LANGS = [
	"zh_CN",
	"zh_TW",
	"zh_HK",
	"en",
	"ja",
	"ko",
	"es",
	"th",
	"vi",
	"tr",
	"id",
];

const HELP = `Generate taxonomy template from posts and changelog entries

Usage:
  node scripts/generate-taxonomy.js [options]

Options:
  --posts <dir>        Posts directory (default: ./posts)
  --changelog <dir>    Changelog directory (default: ./changelog)
  --out <dir>          Taxonomy output directory (default: ./taxonomy)
  --lang <codes>       Comma-separated language codes (repeatable).
                       Default: all supported site languages.
  -h, --help           Show this help

Behavior:
  Existing files are merged, not replaced: a tag/category that already has a
  non-empty translation keeps its value. New keys are added with "".
`;

function normalizeLang(value) {
	const canon = String(value ?? "")
		.trim()
		.toLowerCase()
		.replace(/[_\s]+/g, "-");
	if (!canon) return null;
	if (canon.startsWith("zh")) {
		if (/(?:^|-)hk(?:$|-)/.test(canon) || /(?:^|-)mo(?:$|-)/.test(canon))
			return "zh_HK";
		if (/(?:^|-)tw(?:$|-)/.test(canon) || canon.includes("hant"))
			return "zh_TW";
		return "zh_CN";
	}
	const base = canon.split("-")[0];
	if (base === "jp") return "ja";
	return (
		SUPPORTED_LANGS.find(
			(lang) => lang.toLowerCase() === base || lang.toLowerCase() === canon,
		) ?? null
	);
}

function parseArgs(argv) {
	const options = {
		postsDir: path.join(ROOT, "posts"),
		changelogDir: path.join(ROOT, "changelog"),
		outDir: path.join(ROOT, "taxonomy"),
		langs: [],
		help: false,
	};
	const addLangs = (value) => {
		for (const part of String(value ?? "").split(",")) {
			const trimmed = part.trim();
			if (!trimmed) continue;
			const lang = normalizeLang(trimmed);
			if (!lang) {
				throw new Error(
					`Unsupported language "${trimmed}". Supported: ${SUPPORTED_LANGS.join(", ")}`,
				);
			}
			if (!options.langs.includes(lang)) options.langs.push(lang);
		}
	};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--help" || arg === "-h") {
			options.help = true;
		} else if (arg === "--posts") {
			const value = argv[++i];
			if (!value) throw new Error("--posts requires a directory");
			options.postsDir = path.resolve(ROOT, value);
		} else if (arg === "--changelog") {
			const value = argv[++i];
			if (!value) throw new Error("--changelog requires a directory");
			options.changelogDir = path.resolve(ROOT, value);
		} else if (arg === "--out") {
			const value = argv[++i];
			if (!value) throw new Error("--out requires a directory");
			options.outDir = path.resolve(ROOT, value);
		} else if (arg === "--lang") {
			const value = argv[++i];
			if (!value) throw new Error("--lang requires a language code");
			addLangs(value);
		} else if (arg.startsWith("--lang=")) {
			addLangs(arg.slice("--lang=".length));
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}
	return options;
}

function stripBom(text) {
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function extractFrontmatter(text) {
	const lines = stripBom(text).split(/\r?\n/);
	if (lines[0]?.trim() !== "---") return "";
	for (let i = 1; i < lines.length; i++) {
		if (lines[i].trim() === "---") return lines.slice(1, i).join("\n");
	}
	return "";
}

function stripInlineComment(value) {
	let quote = "";
	for (let i = 0; i < value.length; i++) {
		const ch = value[i];
		if (quote) {
			if (ch === "\\" && quote === '"') {
				i++;
				continue;
			}
			if (ch === quote) {
				if (quote === "'" && value[i + 1] === "'") {
					i++;
					continue;
				}
				quote = "";
			}
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			continue;
		}
		if (ch === "#" && (i === 0 || /\s/.test(value[i - 1]))) {
			return value.slice(0, i);
		}
	}
	return value;
}

function parseScalar(raw) {
	const value = stripInlineComment(String(raw ?? "")).trim();
	if (!value) return "";
	const first = value[0];
	if (
		(first === '"' || first === "'") &&
		value.length >= 2 &&
		value.endsWith(first)
	) {
		const inner = value.slice(1, -1);
		if (first === "'") return inner.replace(/''/g, "'").trim();
		try {
			return String(JSON.parse(value)).trim();
		} catch {
			return inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
		}
	}
	return value;
}

function splitFlowList(inner) {
	const items = [];
	let current = "";
	let quote = "";
	for (let i = 0; i < inner.length; i++) {
		const ch = inner[i];
		if (quote) {
			if (ch === "\\" && quote === '"' && i + 1 < inner.length) {
				current += ch + inner[++i];
				continue;
			}
			if (ch === quote) {
				if (quote === "'" && inner[i + 1] === "'") {
					current += ch + inner[++i];
					continue;
				}
				quote = "";
			}
			current += ch;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === ",") {
			items.push(current);
			current = "";
			continue;
		}
		current += ch;
	}
	items.push(current);
	return items;
}

function parseFrontmatterFields(frontmatter) {
	const lines = frontmatter.split(/\r?\n/);
	const fields = { tags: [], category: "", lang: "" };
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
		if (!match) continue;
		const key = match[1].toLowerCase();
		if (key !== "tags" && key !== "category" && key !== "lang") continue;
		const rest = match[2].trim();

		if (key === "tags") {
			if (rest.startsWith("[")) {
				let flow = rest;
				while (!flow.includes("]") && i + 1 < lines.length) {
					flow += ` ${lines[++i].trim()}`;
				}
				const start = flow.indexOf("[");
				const end = flow.lastIndexOf("]");
				const inner =
					end > start ? flow.slice(start + 1, end) : flow.slice(start + 1);
				for (const part of splitFlowList(inner)) {
					const tag = parseScalar(part);
					if (tag) fields.tags.push(tag);
				}
			} else if (rest === "" || rest.startsWith("#")) {
				for (let j = i + 1; j < lines.length; j++) {
					const item = /^\s*-\s*(.*)$/.exec(lines[j]);
					if (!item) {
						if (lines[j].trim() === "") continue;
						break;
					}
					const tag = parseScalar(item[1]);
					if (tag) fields.tags.push(tag);
					i = j;
				}
			} else {
				const tag = parseScalar(rest);
				if (tag) fields.tags.push(tag);
			}
		} else {
			const scalar = parseScalar(rest);
			if (key === "category") fields.category = scalar;
			else fields.lang = scalar;
		}
	}
	return fields;
}

function walkPosts(dir, files = []) {
	if (!fs.existsSync(dir)) return files;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (entry.name.startsWith(".")) continue;
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) walkPosts(full, files);
		else if (entry.isFile() && /\.(md|mdx)$/i.test(entry.name))
			files.push(full);
	}
	return files;
}

function collectTaxonomy(dirs) {
	const tags = new Set();
	const categories = new Set();
	const langs = new Set();
	const files = dirs.flatMap((dir) => walkPosts(dir)).sort();
	for (const file of files) {
		const fields = parseFrontmatterFields(
			extractFrontmatter(fs.readFileSync(file, "utf8")),
		);
		for (const tag of fields.tags) {
			const key = tag.trim().toLowerCase();
			if (key) tags.add(key);
		}
		if (fields.category) {
			const key = fields.category.trim().toLowerCase();
			if (key) categories.add(key);
		}
		if (fields.lang) {
			const lang = normalizeLang(fields.lang);
			if (lang) langs.add(lang);
		}
	}
	return { tags, categories, langs, fileCount: files.length };
}

function readExistingTable(file, label) {
	const table = { tag: {}, category: {} };
	if (!fs.existsSync(file)) return table;
	let parsed;
	try {
		parsed = JSON.parse(fs.readFileSync(file, "utf8"));
	} catch (error) {
		throw new Error(`${label}: invalid JSON: ${error.message}`);
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(`${label}: top-level value must be an object`);
	}
	for (const kind of ["tag", "category"]) {
		const section = parsed[kind];
		if (section === undefined) continue;
		if (
			section === null ||
			typeof section !== "object" ||
			Array.isArray(section)
		) {
			throw new Error(`${label}: "${kind}" must be an object`);
		}
		for (const [rawKey, rawValue] of Object.entries(section)) {
			if (typeof rawValue !== "string") {
				throw new Error(`${label}: ${kind}.${rawKey} must be a string`);
			}
			const key = rawKey.trim().toLowerCase();
			if (!key) continue;
			table[kind][key] = rawValue;
		}
	}
	return table;
}

function mergeTable(existing, collected) {
	const result = { tag: {}, category: {} };
	let added = 0;
	let translated = 0;
	for (const [kind, keys] of [
		["tag", collected.tags],
		["category", collected.categories],
	]) {
		const allKeys = new Set([...Object.keys(existing[kind]), ...keys]);
		for (const key of [...allKeys].sort()) {
			const current = existing[kind][key];
			if (current !== undefined && current.trim() !== "") {
				result[kind][key] = current;
				translated++;
			} else {
				result[kind][key] = "";
				if (current === undefined) added++;
			}
		}
	}
	return { table: result, added, translated };
}

function resolveLanguages(options) {
	if (options.langs.length) return options.langs;
	return [...SUPPORTED_LANGS];
}

function main() {
	const options = parseArgs(process.argv.slice(2));
	if (options.help) {
		process.stdout.write(HELP);
		return;
	}
	const collected = collectTaxonomy([options.postsDir, options.changelogDir]);
	const langs = resolveLanguages(options);
	fs.mkdirSync(options.outDir, { recursive: true });

	const tagCount = collected.tags.size;
	const categoryCount = collected.categories.size;
	console.log(
		`[taxonomy] scanned ${collected.fileCount} file(s): ${tagCount} tag(s), ${categoryCount} category(ies)`,
	);

	for (const lang of langs) {
		const file = path.join(options.outDir, `${lang}.json`);
		const rel = path.relative(ROOT, file).replace(/\\/g, "/");
		const label = rel.startsWith("..") ? file : rel;
		const existed = fs.existsSync(file);
		const existing = readExistingTable(file, label);
		const { table, added, translated } = mergeTable(existing, collected);
		fs.writeFileSync(file, `${JSON.stringify(table, null, "\t")}\n`);
		console.log(
			`[taxonomy] ${existed ? "updated" : "created"} ${label} (+${added} new key(s), ${translated} translation(s) kept)`,
		);
	}
}

try {
	main();
} catch (error) {
	console.error(`Error: ${error.message}`);
	process.exit(1);
}
