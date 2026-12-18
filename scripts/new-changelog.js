#!/usr/bin/env node
// scripts/new-changelog.js
//
// Create a new changelog entry under changelog/. Entries mirror the site's
// changelog collection layout:
//   no --lang, no --bundle : changelog/<name>.md        (defaults to lang en)
//   --bundle, no --lang    : changelog/<name>/index.md  (defaults to lang en)
//   --lang <code>          : changelog/<name>/<code>.md (one file per language)
//
// Language must be expressed via the file name for multi-language entries so
// the site can group versions and build logical URLs; `index.md` is only used
// for a single-language bundle.
//
// Entry body templates live in templates/changelog/<lang>.md (falling back to
// templates/changelog/default.md); `--template <file>` overrides them.
//
// Usage:
//   pnpm new-changelog
//   pnpm new-changelog -- 2026-12-18 --type feature --lang zh_CN,en
//   pnpm new-changelog -- v1.4.0 --title "Some release" --time 16:40:30+08:00
//
// Existing files are never overwritten.

import { randomUUID } from "node:crypto";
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

const CHANGELOG_TYPES = [
	"feature",
	"fix",
	"improvement",
	"breaking",
	"maintenance",
];

const ENCRYPTION_ALGORITHMS = ["aes-256-gcm"];

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// Same shape the changelog schema accepts.
const TIME_RE =
	/^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:[01]\d|2[0-3])(?::?[0-5]\d)?)?$/;

const HELP = `Create a new changelog entry

Usage:
  pnpm new-changelog -- [name] [options]

Arguments:
  name                 Entry slug / folder under changelog/
                       (default: --date, i.e. today).
                       Date-like names (2026-12-18 or 2026/12/18) get no title
                       so the site falls back to showing the date.

Layout:
  (default)            changelog/<name>.md        lang: en
  --bundle             changelog/<name>/index.md  lang: en
  --lang <codes>       changelog/<name>/<lang>.md for each language

Options:
  --lang <codes>       Comma-separated language codes (repeatable).
                       When omitted, a single en version is created using the
                       flat file layout above.
  --bundle             Put a single-language entry in <name>/index.md so
                       bundle assets can live next to it.
  --date <YYYY-MM-DD>  Release date (default: today)
  --time <value>       Time for same-day ordering, e.g. 16:40, 16:40:30,
                       16:40:30+08:00, 16:40:30+0800, 16:40Z
                       (default: local time with seconds + device timezone)
  --version <ver>      Optional version label (optional on the site)
  --title <text>       Entry title (default: name, unless name is date-like)
  --description <text> Summary text (default: "")
  --image <value>      Cover image: URL, /public path or bundle relative path
  --tags <a,b>         Comma-separated tags
  --category <text>    Category (default: "")
  --type <type>        ${CHANGELOG_TYPES.join(" | ")}
  --pinned             Pin the entry (major release)
  --draft              Mark the entry as draft
  --translation-key <key>  Explicit translation group key
  --template <file>    Body template file (relative to the repo root).
                       Default: templates/changelog/<lang>.md, falling back
                       to templates/changelog/default.md

Encryption:
  --encrypt            Add algorithm + password frontmatter (locked entry).
                       password defaults to a random UUID placeholder.
  --algorithm <name>   Encryption algorithm (default: aes-256-gcm); implies
                       --encrypt. Supported: ${ENCRYPTION_ALGORITHMS.join(", ")}
  --password <value>   Plaintext password; implies --encrypt. Only keep it in
                       a private content repo. Default: random UUID.

  -h, --help           Show this help

Output:
  Existing files are never overwritten.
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

function formatDate(date) {
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

function formatTimezoneOffset(date) {
	const total = -date.getTimezoneOffset();
	if (total === 0) return "Z";
	const sign = total > 0 ? "+" : "-";
	const abs = Math.abs(total);
	const hours = String(Math.floor(abs / 60)).padStart(2, "0");
	const minutes = String(abs % 60).padStart(2, "0");
	return `${sign}${hours}:${minutes}`;
}

function formatLocalTime(date) {
	const hours = String(date.getHours()).padStart(2, "0");
	const minutes = String(date.getMinutes()).padStart(2, "0");
	const seconds = String(date.getSeconds()).padStart(2, "0");
	return `${hours}:${minutes}:${seconds}${formatTimezoneOffset(date)}`;
}

function validateDate(value, label = "--date") {
	const str = String(value ?? "").trim();
	const match = DATE_RE.exec(str);
	if (!match) {
		throw new Error(`Invalid ${label} "${value}": expected YYYY-MM-DD`);
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const check = new Date(Date.UTC(year, month - 1, day));
	if (
		check.getUTCFullYear() !== year ||
		check.getUTCMonth() !== month - 1 ||
		check.getUTCDate() !== day
	) {
		throw new Error(`Invalid ${label} "${value}": not a real calendar date`);
	}
	return str;
}

function validateDateSafe(value) {
	try {
		validateDate(value);
		return true;
	} catch {
		return false;
	}
}

/**
 * Extract a YYYY-MM-DD date from a date-like name (2026-12-18 or 2026/12/18).
 * Returns null when the name is not date-like; throws when it looks like a
 * date but is not a real calendar date.
 */
function dateFromName(name) {
	const segments = name.split("/");
	let candidate = null;
	if (segments.length === 3) {
		if (
			/^\d{4}$/.test(segments[0]) &&
			/^\d{2}$/.test(segments[1]) &&
			/^\d{2}$/.test(segments[2])
		) {
			candidate = `${segments[0]}-${segments[1]}-${segments[2]}`;
		}
	} else {
		const last = segments[segments.length - 1] ?? "";
		if (DATE_RE.test(last)) candidate = last;
	}
	if (!candidate) return null;
	if (!validateDateSafe(candidate)) {
		throw new Error(`Invalid date in name "${name}": not a real calendar date`);
	}
	return candidate;
}

function normalizeName(raw) {
	let name = String(raw ?? "")
		.trim()
		.replace(/\\/g, "/")
		.replace(/\.(md|mdx)$/i, "")
		.replace(/\/index$/i, "")
		.replace(/^\/+|\/+$/g, "");
	if (!name) name = "index";
	if (name.split("/").some((segment) => segment === ".." || segment === ".")) {
		throw new Error(
			`Invalid name "${raw}": path segments ".." / "." are not allowed`,
		);
	}
	if (path.isAbsolute(name)) {
		throw new Error(`Invalid name "${raw}": must be relative to changelog/`);
	}
	return name;
}

function addLangs(options, value) {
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
}

function validateAlgorithm(raw) {
	const value = String(raw ?? "")
		.trim()
		.toLowerCase();
	if (!ENCRYPTION_ALGORITHMS.includes(value)) {
		throw new Error(
			`Unsupported --algorithm "${raw}". Supported: ${ENCRYPTION_ALGORITHMS.join(", ")}`,
		);
	}
	return value;
}

function validateType(raw) {
	const value = String(raw ?? "")
		.trim()
		.toLowerCase();
	if (!CHANGELOG_TYPES.includes(value)) {
		throw new Error(
			`Invalid --type "${raw}". Supported: ${CHANGELOG_TYPES.join(", ")}`,
		);
	}
	return value;
}

function splitTags(raw) {
	return String(raw ?? "")
		.split(",")
		.map((tag) => tag.trim())
		.filter(Boolean);
}

function parseArgs(argv) {
	const options = {
		name: "",
		langs: [],
		bundle: false,
		date: null,
		time: null,
		version: "",
		title: null,
		description: "",
		image: "",
		tags: [],
		category: "",
		type: "",
		pinned: false,
		draft: false,
		encrypt: false,
		algorithm: "",
		password: "",
		passwordGenerated: false,
		template: "",
		translationKey: "",
		help: false,
	};

	const readValue = (arg, argv, index) => {
		const value = argv[index + 1];
		if (value === undefined || value.startsWith("--")) {
			throw new Error(`${arg} requires a value`);
		}
		return value;
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		// pnpm forwards the `--` separator literally; ignore it.
		if (arg === "--") continue;
		if (arg === "--help" || arg === "-h") {
			options.help = true;
		} else if (arg === "--pinned") {
			options.pinned = true;
		} else if (arg === "--draft") {
			options.draft = true;
		} else if (arg === "--bundle") {
			options.bundle = true;
		} else if (arg === "--encrypt") {
			options.encrypt = true;
		} else if (arg === "--algorithm") {
			options.algorithm = validateAlgorithm(readValue(arg, argv, i++));
			options.encrypt = true;
		} else if (arg.startsWith("--algorithm=")) {
			options.algorithm = validateAlgorithm(arg.slice("--algorithm=".length));
			options.encrypt = true;
		} else if (arg === "--password") {
			const value = readValue(arg, argv, i++);
			if (!value) throw new Error("--password requires a non-empty value");
			options.password = value;
			options.encrypt = true;
		} else if (arg.startsWith("--password=")) {
			const value = arg.slice("--password=".length);
			if (!value) throw new Error("--password requires a non-empty value");
			options.password = value;
			options.encrypt = true;
		} else if (arg === "--lang") {
			addLangs(options, readValue(arg, argv, i++));
		} else if (arg.startsWith("--lang=")) {
			addLangs(options, arg.slice("--lang=".length));
		} else if (arg === "--date") {
			options.date = validateDate(readValue(arg, argv, i++));
		} else if (arg.startsWith("--date=")) {
			options.date = validateDate(arg.slice("--date=".length));
		} else if (arg === "--time") {
			options.time = readValue(arg, argv, i++).trim();
		} else if (arg.startsWith("--time=")) {
			options.time = arg.slice("--time=".length).trim();
		} else if (arg === "--version") {
			options.version = readValue(arg, argv, i++).trim();
		} else if (arg.startsWith("--version=")) {
			options.version = arg.slice("--version=".length).trim();
		} else if (arg === "--title") {
			options.title = readValue(arg, argv, i++);
		} else if (arg.startsWith("--title=")) {
			options.title = arg.slice("--title=".length);
		} else if (arg === "--description") {
			options.description = readValue(arg, argv, i++);
		} else if (arg.startsWith("--description=")) {
			options.description = arg.slice("--description=".length);
		} else if (arg === "--image") {
			options.image = readValue(arg, argv, i++);
		} else if (arg.startsWith("--image=")) {
			options.image = arg.slice("--image=".length);
		} else if (arg === "--tags") {
			options.tags = splitTags(readValue(arg, argv, i++));
		} else if (arg.startsWith("--tags=")) {
			options.tags = splitTags(arg.slice("--tags=".length));
		} else if (arg === "--category") {
			options.category = readValue(arg, argv, i++);
		} else if (arg.startsWith("--category=")) {
			options.category = arg.slice("--category=".length);
		} else if (arg === "--type") {
			options.type = validateType(readValue(arg, argv, i++));
		} else if (arg.startsWith("--type=")) {
			options.type = validateType(arg.slice("--type=".length));
		} else if (arg === "--translation-key") {
			options.translationKey = readValue(arg, argv, i++).trim();
		} else if (arg.startsWith("--translation-key=")) {
			options.translationKey = arg.slice("--translation-key=".length).trim();
		} else if (arg === "--template") {
			options.template = readValue(arg, argv, i++);
		} else if (arg.startsWith("--template=")) {
			options.template = arg.slice("--template=".length);
		} else if (arg.startsWith("-")) {
			throw new Error(`Unknown argument: ${arg}`);
		} else if (!options.name) {
			options.name = arg;
		} else {
			throw new Error(`Unexpected argument: ${arg}`);
		}
	}

	if (options.time && !TIME_RE.test(options.time)) {
		throw new Error(
			`Invalid --time "${options.time}": expected HH:mm or HH:mm:ss with optional Z / +08:00 / +0800 timezone`,
		);
	}
	if (options.encrypt) {
		if (!options.algorithm) options.algorithm = ENCRYPTION_ALGORITHMS[0];
		if (!options.password) {
			options.password = randomUUID();
			options.passwordGenerated = true;
		}
	}
	return options;
}

function yamlString(value) {
	return JSON.stringify(String(value));
}

function renderFrontmatter(options, title, lang) {
	const lines = ["---", `date: ${options.date}`];
	if (options.time) lines.push(`time: ${yamlString(options.time)}`);
	if (options.version) lines.push(`version: ${yamlString(options.version)}`);
	if (title) lines.push(`title: ${yamlString(title)}`);
	lines.push(`description: ${yamlString(options.description)}`);
	lines.push(`image: ${yamlString(options.image)}`);
	lines.push(
		`tags: [${options.tags.map((tag) => yamlString(tag)).join(", ")}]`,
	);
	lines.push(`category: ${yamlString(options.category)}`);
	if (options.type) lines.push(`type: ${options.type}`);
	lines.push(`pinned: ${options.pinned ? "true" : "false"}`);
	lines.push(`draft: ${options.draft ? "true" : "false"}`);
	if (options.encrypt) {
		lines.push(`algorithm: ${options.algorithm}`);
		lines.push(`password: ${yamlString(options.password)}`);
	}
	lines.push(`lang: ${lang}`);
	if (options.translationKey) {
		lines.push(`translationKey: ${yamlString(options.translationKey)}`);
	}
	lines.push("---");
	return lines.join("\n");
}

function readTemplateFile(relOrAbs) {
	const file = path.resolve(ROOT, relOrAbs);
	if (!fs.existsSync(file)) return null;
	return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}

/**
 * Body template lookup:
 *   --template <file>                 explicit file, used for every language
 *   templates/changelog/<lang>.md     per-language default
 *   templates/changelog/default.md    fallback
 */
function loadBodyTemplate(options, lang) {
	if (options.template) {
		const content = readTemplateFile(options.template);
		if (content === null) {
			throw new Error(`Template file not found: ${options.template}`);
		}
		return content;
	}
	const dir = path.join("templates", "changelog");
	for (const candidate of [`${lang}.md`, "default.md"]) {
		const content = readTemplateFile(path.join(dir, candidate));
		if (content !== null) return content;
	}
	throw new Error(
		`Template not found: templates/changelog/${lang}.md (or templates/changelog/default.md)`,
	);
}

function resolveTargets(options, name) {
	if (options.langs.length === 0) {
		const lang = "en";
		const rel = options.bundle ? `${name}/index.md` : `${name}.md`;
		return [{ lang, rel }];
	}
	return options.langs.map((lang) => ({ lang, rel: `${name}/${lang}.md` }));
}

function main() {
	const options = parseArgs(process.argv.slice(2));
	if (options.help) {
		process.stdout.write(HELP);
		return;
	}

	const name = normalizeName(
		options.name || options.date || formatDate(new Date()),
	);
	const nameDate = dateFromName(name);
	// Explicit --date wins; otherwise a date-like name implies its date.
	options.date ??= nameDate ?? formatDate(new Date());
	const title =
		options.title !== null ? options.title : nameDate ? "" : name;
	options.time ??= formatLocalTime(new Date());

	const targets = resolveTargets(options, name).map((target) => ({
		...target,
		file: path.join(ROOT, "changelog", target.rel),
	}));

	const existing = targets.filter((target) => fs.existsSync(target.file));
	if (existing.length > 0) {
		throw new Error(
			`Changelog file(s) already exist, refusing to overwrite: ${existing
				.map((target) => path.relative(ROOT, target.file).replace(/\\/g, "/"))
				.join(", ")}`,
		);
	}

	for (const target of targets) {
		fs.mkdirSync(path.dirname(target.file), { recursive: true });
		const body = loadBodyTemplate(options, target.lang);
		const content = `${renderFrontmatter(options, title, target.lang)}\n\n${
			body.endsWith("\n") ? body : `${body}\n`
		}`;
		fs.writeFileSync(target.file, content);
		const rel = path.relative(ROOT, target.file).replace(/\\/g, "/");
		console.log(`Changelog ${rel} created`);
	}

	if (options.passwordGenerated) {
		console.warn(
			"Warning: generated a random UUID placeholder password; replace it before publishing",
		);
	}
}

try {
	main();
} catch (error) {
	console.error(`Error: ${error.message}`);
	process.exit(1);
}
