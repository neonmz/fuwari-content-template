#!/usr/bin/env node
// scripts/new-post.js
//
// Create a new post under posts/. Layout mirrors the site's posts collection:
//   no --lang, no --bundle : posts/<name>.md        (defaults to lang en)
//   --bundle, no --lang    : posts/<name>/index.md  (defaults to lang en)
//   --lang <code>          : posts/<name>/<code>.md (one file per language)
//
// Usage:
//   pnpm new-post -- my-post
//   pnpm new-post -- my-post --lang zh_CN,en
//   pnpm new-post -- my-post --bundle --encrypt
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

const ENCRYPTION_ALGORITHMS = ["aes-256-gcm"];

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const HELP = `Create a new post

Usage:
  pnpm new-post -- <name> [options]

Arguments:
  name                 Post slug / folder under posts/ (required).

Layout:
  (default)            posts/<name>.md        lang: en
  --bundle             posts/<name>/index.md  lang: en
  --lang <codes>       posts/<name>/<lang>.md for each language

Options:
  --lang <codes>       Comma-separated language codes (repeatable).
                       When omitted, a single en version is created using the
                       flat file layout above.
  --bundle             Put a single-language post in <name>/index.md so
                       bundle assets can live next to it.
  --date <YYYY-MM-DD>  Published date (default: today)
  --updated <date>     Updated date (default: omitted)
  --title <text>       Post title (default: name)
  --description <text> Summary text (default: "")
  --image <value>      Cover image: URL, /public path or bundle relative path
  --tags <a,b>         Comma-separated tags
  --category <text>    Category (default: "")
  --draft              Mark the post as draft
  --translation-key <key>  Explicit translation group key

Encryption:
  --encrypt            Add algorithm + password frontmatter (locked post).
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

function validateDate(value, label) {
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

function normalizeName(raw) {
	const name = String(raw ?? "")
		.trim()
		.replace(/\\/g, "/")
		.replace(/\.(md|mdx)$/i, "")
		.replace(/\/index$/i, "")
		.replace(/^\/+|\/+$/g, "");
	if (!name) {
		throw new Error(
			`No post name provided\nUsage: pnpm new-post -- <name>`,
		);
	}
	if (name.split("/").some((segment) => segment === ".." || segment === ".")) {
		throw new Error(
			`Invalid name "${raw}": path segments ".." / "." are not allowed`,
		);
	}
	if (path.isAbsolute(name)) {
		throw new Error(`Invalid name "${raw}": must be relative to posts/`);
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
		date: formatDate(new Date()),
		updated: "",
		title: null,
		description: "",
		image: "",
		tags: [],
		category: "",
		draft: false,
		encrypt: false,
		algorithm: "",
		password: "",
		passwordGenerated: false,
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
			options.date = validateDate(readValue(arg, argv, i++), "--date");
		} else if (arg.startsWith("--date=")) {
			options.date = validateDate(arg.slice("--date=".length), "--date");
		} else if (arg === "--updated") {
			options.updated = validateDate(readValue(arg, argv, i++), "--updated");
		} else if (arg.startsWith("--updated=")) {
			options.updated = validateDate(
				arg.slice("--updated=".length),
				"--updated",
			);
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
		} else if (arg === "--translation-key") {
			options.translationKey = readValue(arg, argv, i++).trim();
		} else if (arg.startsWith("--translation-key=")) {
			options.translationKey = arg.slice("--translation-key=".length).trim();
		} else if (arg.startsWith("-")) {
			throw new Error(`Unknown argument: ${arg}`);
		} else if (!options.name) {
			options.name = arg;
		} else {
			throw new Error(`Unexpected argument: ${arg}`);
		}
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
	const lines = ["---", `title: ${yamlString(title)}`];
	lines.push(`published: ${options.date}`);
	if (options.updated) lines.push(`updated: ${options.updated}`);
	lines.push(`description: ${yamlString(options.description)}`);
	lines.push(`image: ${yamlString(options.image)}`);
	lines.push(
		`tags: [${options.tags.map((tag) => yamlString(tag)).join(", ")}]`,
	);
	lines.push(
		options.category
			? `category: ${yamlString(options.category)}`
			: 'category: ""',
	);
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

	const name = normalizeName(options.name);
	const title =
		options.title !== null ? options.title : name.split("/").pop() || name;

	const targets = resolveTargets(options, name).map((target) => ({
		...target,
		file: path.join(ROOT, "posts", target.rel),
	}));

	const existing = targets.filter((target) => fs.existsSync(target.file));
	if (existing.length > 0) {
		throw new Error(
			`Post file(s) already exist, refusing to overwrite: ${existing
				.map((target) => path.relative(ROOT, target.file).replace(/\\/g, "/"))
				.join(", ")}`,
		);
	}

	for (const target of targets) {
		fs.mkdirSync(path.dirname(target.file), { recursive: true });
		const content = `${renderFrontmatter(options, title, target.lang)}\n`;
		fs.writeFileSync(target.file, content);
		const rel = path.relative(ROOT, target.file).replace(/\\/g, "/");
		console.log(`Post ${rel} created`);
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
