// Teste do design H1 — Violeta & Laranja Âmbar, vidro em toda a
// estrutura (2026-12-06, escolhido pelo Renato). Roda com
// `node --test tests/h1-glass.test.mjs`. São asserções sobre o CSS e o
// HTML: a paleta exata da H1, o glassmorphism (backdrop-filter) em
// todas as superfícies, o botão laranja sólido como contraste e a
// ausência do roxo antigo (#6d28d9) e do fundo preto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(
  join(root, "src/styles/studio-fase1.css"),
  "utf8",
);
const html = readFileSync(join(root, "index.html"), "utf8");

test("paleta H1: fundo violeta-azul e botão laranja âmbar", () => {
  for (const hex of ["#23234f", "#17173a", "#10102a", "#ff9a3c", "#ff6a00"]) {
    assert.ok(
      css.toLowerCase().includes(hex),
      `CSS deveria conter ${hex}`,
    );
  }
  assert.match(
    css,
    /linear-gradient\(180deg, #23234f 0%, #17173a 48%, #10102a 100%\)/,
  );
  assert.match(
    css,
    /linear-gradient\(135deg, #ff9a3c, #ff6a00\)/,
  );
});

test("vidro em toda a estrutura: backdrop-filter nas superfícies", () => {
  const uses = css.match(/backdrop-filter:/g) ?? [];
  assert.ok(
    uses.length >= 10,
    `esperava ao menos 10 backdrop-filter, achou ${uses.length}`,
  );
  for (const sel of [
    ".wizard-card",
    ".wizard-landing",
    ".wizard-card-footer",
    ".modal",
    ".notice",
    ".wizard-card .import-dropzone",
    ".caption-row",
  ]) {
    const block = css.slice(css.indexOf(sel));
    assert.match(
      block.slice(0, 600),
      /backdrop-filter:/,
      `${sel} deveria ter backdrop-filter`,
    );
  }
});

test("tokens de vidro: opacidade, blur e borda consistentes", () => {
  assert.match(css, /--glass-bg: rgba\(35, 35, 77, 0\.55\)/);
  assert.match(css, /--glass-bg-strong: rgba\(35, 35, 77, 0\.78\)/);
  assert.match(css, /--glass-blur: blur\(18px\) saturate\(140%\)/);
  assert.match(css, /--glass-border: rgba\(255, 255, 255, 0\.14\)/);
  assert.match(css, /--glass-shadow: 0 24px 48px rgba\(0, 0, 0, 0\.45\)/);
});

test("botão principal é o degradê laranja sólido, não vidro", () => {
  const block = css.slice(css.indexOf(".wizard-card .primary {"));
  assert.match(block.slice(0, 500), /background: var\(--accent-gradient\)/);
  assert.ok(!block.slice(0, 500).includes("backdrop-filter"));
  assert.match(block.slice(0, 500), /box-shadow: 0 12px 28px rgba\(255, 106, 0, 0\.35\)/);
});

test("o roxo antigo e o fundo preto sumiram", () => {
  assert.ok(!css.toLowerCase().includes("#6d28d9"), "roxo #6d28d9 ainda presente");
  assert.ok(!css.toLowerCase().includes("#8b5cf6"), "roxo #8b5cf6 ainda presente");
  assert.ok(!css.includes("background: #000"), "fundo preto #000 ainda presente");
});

test("index.html: cor do tema H1 e fonte Inter", () => {
  assert.match(html, /content="#17173a"/);
  assert.match(html, /family=Inter/);
});
