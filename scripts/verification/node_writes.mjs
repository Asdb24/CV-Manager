// TypeScript's locked parser inspects JS/TS syntax. This program writes only stdout.
import ts from "typescript";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { parseDocument } from "yaml";
import path from "node:path";

const writes = new Set([
  "writeFile",
  "writeFileSync",
  "appendFile",
  "appendFileSync",
  "copyFile",
  "copyFileSync",
  "rename",
  "renameSync",
  "rm",
  "rmSync",
  "unlink",
  "unlinkSync",
  "truncate",
  "truncateSync",
  "open",
  "openSync",
  "createWriteStream",
  "mkdir",
  "mkdirSync",
  "mkdtemp",
  "screenshot",
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
]);
const input = JSON.parse(readFileSync(0, "utf8"));
const result = [];
for (const file of input.files) {
  const text = readFileSync(file, "utf8");
  if (file.endsWith(".yml") || file.endsWith(".yaml")) {
    const yaml = parseDocument(text, { uniqueKeys: true });
    if (yaml.errors.length) throw new Error("WORKFLOW_YAML_INVALID");
    const object = yaml.toJS({ maxAliasCount: 0 });
    const items = Object.values(object.jobs ?? {}).flatMap((job) =>
      (job.steps ?? [])
        .filter((step) => step.run)
        .map((step) => ({ file, step: step.name ?? "unnamed", run: step.run })),
    );
    const inspected = spawnSync(
      "pwsh",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-File",
        path.join(import.meta.dirname, "powershell_writes.ps1"),
      ],
      {
        input: JSON.stringify(items),
        encoding: "utf8",
        shell: false,
        timeout: 30000,
      },
    );
    if (inspected.status !== 0)
      throw new Error("WORKFLOW_SHELL_INVENTORY_FAILED");
    result.push(...JSON.parse(inspected.stdout));
    continue;
  }
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".ts") || file.endsWith(".mts")
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS,
  );
  if (source.parseDiagnostics.length)
    throw new Error("VERIFICATION_SOURCE_SYNTAX_INVALID:" + file);
  const aliases = new Map();
  function bindings(node) {
    if (ts.isImportSpecifier(node))
      aliases.set(node.name.text, node.propertyName?.text ?? node.name.text);
    if (ts.isBindingElement(node) && ts.isIdentifier(node.name))
      aliases.set(
        node.name.text,
        node.propertyName?.getText(source) ?? node.name.text,
      );
    ts.forEachChild(node, bindings);
  }
  bindings(source);
  function visit(node) {
    if (
      ts.isPropertyAssignment(node) &&
      ["outputFile", "outputDir"].includes(
        node.name.getText(source).replaceAll('"', ""),
      )
    ) {
      result.push({
        file,
        api: "framework-output",
        line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        call_sha256: createHash("sha256")
          .update(node.getText(source))
          .digest("hex"),
      });
    }
    if (ts.isCallExpression(node)) {
      const expression = node.expression;
      let api = ts.isPropertyAccessExpression(expression)
        ? expression.name.text
        : ts.isElementAccessExpression(expression) &&
            ts.isStringLiteral(expression.argumentExpression)
          ? expression.argumentExpression.text
          : ts.isIdentifier(expression)
            ? (aliases.get(expression.text) ?? expression.text)
            : "";
      const shell =
        ["spawn", "spawnSync"].includes(api) &&
        node.arguments.some(
          (argument) =>
            ts.isObjectLiteralExpression(argument) &&
            argument.properties.some(
              (property) =>
                ts.isPropertyAssignment(property) &&
                property.name.getText(source) === "shell" &&
                property.initializer.kind !== ts.SyntaxKind.FalseKeyword,
            ),
        );
      if (writes.has(api) || shell) {
        if (shell) api = "shell-process";
        result.push({
          file,
          api,
          line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          call_sha256: createHash("sha256")
            .update(node.getText(source))
            .digest("hex"),
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
console.log(JSON.stringify(result));
