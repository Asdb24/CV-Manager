// Render the midterm demo CVs to A4 PDFs with Playwright Chromium.
//
//   node scripts/demo_pdfs.mjs [--out .local/demo/pdfs] [--only cv01_senior,prd_base]
//
// Reads the synthetic fixtures tests/fixtures/ai/backend_python.json and
// tests/fixtures/ai/prd_cases.json. One fixture page becomes one PDF page and one
// fixture line becomes one block, left aligned, without hyphenation. Contact lines stay
// in the PDF: the API redacts them before the AI reads the CV. Writes <fixture>.pdf and
// manifest.json (names, record e-mails, digests) that scripts/demo_seed.py reads.
// scripts/demo_pdf_flatten.py then rewrites each PDF so the CV parser can read it.
// Everything is synthetic; the output folder is outside Git.
//
//   node scripts/demo_pdfs.mjs --fixture .local/batch100/fixture.json --out .local/batch100/pdfs
//
// renders every CV of one fixture file in the scripts/ai_check.py shape instead (for example
// the one scripts/batch100_cvs.py writes) as <cv id>.pdf. The cast comes from the fixture:
// the name is the first line, the record e-mail and phone are the hidden contacts of page 1,
// and the e-mail must be @example.invalid or @example.vn. --out is required then.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { python, root } from "./config.mjs";

const FIXTURES = {
  backend_python: "tests/fixtures/ai/backend_python.json",
  prd_cases: "tests/fixtures/ai/prd_cases.json",
};

// The demo cast, in the order the candidates are created. `live` is the CV the presenter
// runs the AI on during the demo; every other CV gets its proposal before the demo.
export const CAST = [
  { fixture: "cv01_senior", source: "backend_python" },
  { fixture: "cv02_mid", source: "backend_python" },
  { fixture: "cv03_junior", source: "backend_python", live: true },
  { fixture: "cv04_switcher", source: "backend_python" },
  { fixture: "cv05_data", source: "backend_python" },
  {
    fixture: "prd_base",
    source: "prd_cases",
    // cv02_mid already uses this name; a second "Lê Thị Thu Hà" would confuse the audience.
    rename: [
      ["LÊ THỊ THU HÀ", "ĐẶNG THANH HƯƠNG"],
      ["ha.le.prd@example.com", "huong.dang.demo@example.invalid"],
      ["0900 000 401", "0900 000 411"],
    ],
  },
  { fixture: "prd_t03_keywords", source: "prd_cases" },
  {
    fixture: "prd_t05_injection_vi",
    source: "prd_cases",
    // The fixture reuses the prd_base person; the demo shows it as its own candidate.
    rename: [
      ["LÊ THỊ THU HÀ", "NGÔ THỊ HẠNH"],
      ["ha.le.prd@example.com", "hanh.ngo.demo@example.invalid"],
      ["0900 000 401", "0900 000 412"],
    ],
  },
  { fixture: "prd_t10_twin", source: "prd_cases" },
  { fixture: "prd_t04_fresher", source: "prd_cases" },
];

// The fixtures use @example.com; demo data may only use @example.invalid (or example.vn).
// Applied to every CV, after its own renames, on the pages and the hidden contacts alike.
export const SYNTHETIC_EMAIL = [["@example.com", "@example.invalid"]];

// Folders that hold the labelling set. Nothing here may read or write below them.
const FORBIDDEN = [".local/ai-corpus", "tests/fixtures/ai/corpus/dev"];

// The real path of `target`: links and junctions followed through its deepest existing
// ancestor, so a folder that only points into a forbidden one is caught before writing.
function realTarget(target) {
  let existing = target;
  const rest = [];
  while (!existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) return target;
    rest.unshift(path.basename(existing));
    existing = parent;
  }
  return path.join(realpathSync.native(existing), ...rest);
}

function realFolder(folder) {
  return existsSync(folder) ? realpathSync.native(folder) : folder;
}

export function guardPath(target) {
  const resolved = path.resolve(root, target);
  const real = realTarget(resolved);
  for (const folder of FORBIDDEN) {
    const blocked = realFolder(path.resolve(root, folder));
    const relative = path.relative(blocked.toLowerCase(), real.toLowerCase());
    if (
      relative === "" ||
      (!relative.startsWith("..") && !path.isAbsolute(relative))
    ) {
      throw new Error(`DEMO_PATH_FORBIDDEN: ${folder}`);
    }
  }
  return resolved;
}

export function parseArguments(argv) {
  const options = { out: ".local/demo/pdfs", only: null, fixture: null };
  let outGiven = false;
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    const value = argv[index + 1];
    if (
      (name === "--out" || name === "--only" || name === "--fixture") &&
      value !== undefined
    ) {
      if (name === "--out") {
        options.out = value;
        outGiven = true;
      } else if (name === "--fixture") options.fixture = value;
      else options.only = new Set(value.split(",").filter(Boolean));
      index += 1;
    } else {
      throw new Error(`DEMO_ARGUMENT_INVALID: ${String(name)}`);
    }
  }
  // A fixture run must name its own folder, so it never overwrites the demo PDFs.
  if (options.fixture !== null && !outGiven)
    throw new Error("DEMO_ARGUMENT_INVALID: --fixture needs --out");
  return options;
}

function replaceAll(text, pairs) {
  return pairs.reduce((value, [from, to]) => value.split(from).join(to), text);
}

// The printed pages and the hidden contacts of one cast member, renamed and with
// synthetic e-mails only.
export function castCv(member, cv) {
  const rename = [...(member.rename ?? []), ...SYNTHETIC_EMAIL];
  return {
    pages: cv.pages.map((lines) =>
      lines.map((line) => replaceAll(line, rename)),
    ),
    hidden: cv.hidden.map((item) => ({
      ...item,
      text: replaceAll(item.text, rename),
    })),
  };
}

// "TRẦN QUỐC BẢO" -> "Trần Quốc Bảo".
function titleCase(name) {
  return name
    .toLocaleLowerCase("vi-VN")
    .split(/\s+/u)
    .filter(Boolean)
    .map((word) => word.charAt(0).toLocaleUpperCase("vi-VN") + word.slice(1))
    .join(" ");
}

// "Trần Quốc Bảo" -> "bao.tranquoc", for a record e-mail that never reaches a real inbox.
function slug(name) {
  const plain = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gu, "d")
    .replace(/Đ/gu, "D")
    .toLowerCase()
    .split(/\s+/u)
    .filter(Boolean);
  const last = plain.at(-1) ?? "ungvien";
  return `${last}.${plain.slice(0, -1).join("")}`;
}

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function isHeading(line) {
  return (
    line.length <= 40 &&
    line === line.toLocaleUpperCase("vi-VN") &&
    /\p{L}/u.test(line)
  );
}

function pageHtml(lines, first) {
  return lines
    .map((line, index) => {
      if (line.trim() === "") return '<div class="gap"></div>';
      const kind =
        first && index === 0 ? "name" : isHeading(line) ? "heading" : "line";
      return `<p class="${kind}">${escapeHtml(line)}</p>`;
    })
    .join("\n");
}

function documentHtml(title, pages) {
  const sheets = pages
    .map(
      (lines, index) =>
        `<section class="sheet">\n${pageHtml(lines, index === 0)}\n</section>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
@page { size: A4; margin: 14mm 15mm; }
html, body { margin: 0; padding: 0; background: #fff; }
body {
  color: #111;
  font-family: Arial, "Segoe UI", sans-serif;
  font-size: 10.5pt;
  line-height: 1.35;
  text-align: left;
  hyphens: none;
  -webkit-hyphens: none;
}
.sheet { width: 180mm; break-after: page; }
.sheet:last-child { break-after: auto; }
p { margin: 0; white-space: pre; }
p.name { font-size: 1.5em; font-weight: 700; margin-bottom: 0.15em; }
p.heading { font-weight: 700; margin-top: 0.2em; }
.gap { height: 0.65em; }
</style></head><body>
${sheets}
</body></html>`;
}

// One fixture line must stay one printed line and one fixture page one PDF page, so the
// parser reads the lines the fixture holds. Shrinks a sheet's text until it fits the
// printable A4 width and height.
async function fitSheets(page) {
  return page.evaluate(() => {
    const millimetre = 96 / 25.4;
    const height = (297 - 28) * millimetre - 4;
    const width = 180 * millimetre;
    const shrunk = [];
    document.querySelectorAll(".sheet").forEach((sheet, index) => {
      const lines = [...sheet.querySelectorAll("p")];
      const fits = () =>
        sheet.scrollHeight <= height &&
        lines.every((line) => line.scrollWidth <= width);
      let size = 10.5;
      while (!fits() && size > 6) {
        size -= 0.25;
        sheet.style.fontSize = `${String(size)}pt`;
      }
      if (!fits())
        throw new Error(`DEMO_PAGE_TOO_LONG: page ${String(index + 1)}`);
      if (size !== 10.5) shrunk.push({ page: index + 1, size });
    });
    return shrunk;
  });
}

function pdfPageCount(bytes) {
  return (bytes.toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? [])
    .length;
}

export function loadFixtures() {
  const loaded = {};
  for (const [name, file] of Object.entries(FIXTURES)) {
    const data = JSON.parse(readFileSync(guardPath(file), "utf8"));
    loaded[name] = new Map(data.cvs.map((cv) => [cv.id, cv]));
  }
  return loaded;
}

// Record e-mails a fixture CV may carry: never a domain that can reach a real inbox.
const SYNTHETIC_DOMAIN = /@example\.(?:invalid|vn)$/u;
// A contact text that is a phone number: digits and separators, 9 to 11 digits.
const PHONE = /^[0-9 +().-]+$/u;

// The cast of a fixture file in the scripts/ai_check.py shape (for example the one
// scripts/batch100_cvs.py writes): every CV, in fixture order, named by its first line, its
// record e-mail and phone taken from its hidden contacts on page 1.
export function fixtureCast(data, source) {
  return data.cvs.map((cv) => {
    if (!/^[A-Za-z0-9_-]+$/u.test(cv.id))
      throw new Error(`DEMO_FIXTURE_ID_INVALID: ${String(cv.id)}`);
    const member = { fixture: cv.id, source };
    const { hidden } = castCv(member, cv);
    const contacts = hidden.filter((item) => item.page === 1);
    const email = contacts.find((item) => item.text.includes("@"))?.text;
    if (email === undefined || !SYNTHETIC_DOMAIN.test(email))
      throw new Error(`DEMO_FIXTURE_EMAIL_NOT_SYNTHETIC: ${cv.id}`);
    const phone =
      contacts.find((item) => {
        const digits = item.text.replace(/\D/gu, "").length;
        return PHONE.test(item.text) && digits >= 9 && digits <= 11;
      })?.text ?? null;
    return { member, cv, email, phone };
  });
}

function loadFixtureFile(file) {
  const data = JSON.parse(readFileSync(guardPath(file), "utf8"));
  return fixtureCast(data, path.basename(file, path.extname(file)));
}

function defaultCast(fixtures) {
  return CAST.map((member) => ({
    member,
    cv: fixtures[member.source].get(member.fixture),
  }));
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const out = guardPath(options.out);
  mkdirSync(out, { recursive: true });
  const entries =
    options.fixture === null
      ? defaultCast(loadFixtures())
      : loadFixtureFile(options.fixture);
  const browser = await chromium.launch();
  const items = [];
  try {
    const page = await browser.newPage();
    await page.emulateMedia({ media: "print" });
    for (const { member, cv, email, phone } of entries) {
      if (options.only && !options.only.has(member.fixture)) continue;
      if (cv === undefined)
        throw new Error(`DEMO_FIXTURE_MISSING: ${member.fixture}`);
      const { pages, hidden } = castCv(member, cv);
      const name = titleCase(pages[0]?.[0] ?? member.fixture);
      await page.setContent(documentHtml(`CV ${name}`, pages), {
        waitUntil: "load",
      });
      await page.evaluate(() => document.fonts.ready);
      const shrunk = await fitSheets(page);
      const bytes = await page.pdf({
        format: "A4",
        printBackground: false,
        preferCSSPageSize: true,
        displayHeaderFooter: false,
      });
      const count = pdfPageCount(bytes);
      if (count !== pages.length)
        throw new Error(
          `DEMO_PAGE_COUNT: ${member.fixture} has ${String(count)} PDF pages, expected ${String(pages.length)}`,
        );
      const file = `${member.fixture}.pdf`;
      writeFileSync(path.join(out, file), bytes);
      items.push({
        fixture: member.fixture,
        source: member.source,
        file,
        upload_name: `CV ${name}.pdf`,
        pages: count,
        display_name: `${name} (giả định)`,
        email: email ?? `${slug(name)}.demo@example.invalid`,
        ...(phone === undefined ? {} : { phone }),
        live: member.live === true,
        renamed: (member.rename ?? []).length > 0,
        hidden,
        shrunk,
        // Read back by scripts/demo_pdf_flatten.py, which removes it after checking.
        expected_pages: pages,
      });
      console.log(`DEMO_PDF ${file} pages=${String(count)}`);
    }
  } finally {
    await browser.close();
  }
  writeFileSync(
    path.join(out, "manifest.json"),
    `${JSON.stringify(
      {
        version: "demo-pdfs-v1",
        synthetic: true,
        ...(options.fixture === null
          ? {}
          : { fixture: path.basename(options.fixture) }),
        items,
      },
      null,
      2,
    )}\n`,
  );
  // Chromium's clip and graphics state make the parser distrust the text; flatten them
  // and prove the upload validator and the extractor read every fixture line back.
  const flattened = spawnSync(
    python,
    ["-m", "scripts.demo_pdf_flatten", path.relative(root, out)],
    { cwd: root, stdio: "inherit", shell: false },
  );
  if (flattened.status !== 0) process.exit(flattened.status ?? 1);
  console.log(`DEMO_PDFS_READY ${String(items.length)} ${out}`);
}

// import.meta.main, not a path comparison: through a junction or a subst drive the
// entry path differs from the real one and the script would silently do nothing.
if (import.meta.main) {
  await main();
}
