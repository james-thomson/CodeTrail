# Code Trail

Keep the question you are answering, and what you learn, while reading unfamiliar Java and TypeScript code.

## Install

```bash
npm install && npm run package
```

Then in VS Code, run **Extensions: Install from VSIX…** and pick `code-trail-0.1.0.vsix`. In a WSL window, install it there: the extension runs on the WSL side (`extensionKind: workspace`), next to the language servers.

Java needs the Red Hat **Language Support for Java** extension. TypeScript and TSX use VS Code's built-in support.

## Use

| Action | Key (Mac: Cmd instead of Ctrl) | Command |
|---|---|---|
| Start a trail with your question | – | `Code Trail: Start Trail` |
| Go to definition, recorded | F12 or Ctrl+Alt+D | `Code Trail: Go to Definition (recorded)` |
| Find references, recorded | Shift+F12 or Ctrl+Alt+R | `Code Trail: Find References (recorded)` |
| Go to implementation, recorded | Ctrl+F12 | `Code Trail: Go to Implementation (recorded)` |
| Note on the current spot | Ctrl+Alt+N | `Code Trail: Add Note` |
| Add this spot | Ctrl+Alt+A | `Code Trail: Add This Spot` |
| Flag / unflag the current spot | Ctrl+Alt+F | `Code Trail: Flag / Unflag Spot` |
| Take me back to the last fork or flag | Ctrl+Alt+B | `Code Trail: Take Me Back` |
| Park a side question | Ctrl+Alt+P | `Code Trail: Park a Side Question` |
| End with what you found out | – | `Code Trail: End Trail…` |
| Reopen or search saved trails | – | `Code Trail: Open or Search Saved Trails…` |
| Export to Markdown | – | `Code Trail: Export Trail to Markdown…` |

- F12, Shift+F12 and Ctrl+F12 only go through Code Trail while a trail is active and you're in a Java/TS/TSX file. To keep the standard keys, set `codeTrail.useStandardKeys` to `false` and use Ctrl+Alt+D / Ctrl+Alt+R.
- Ctrl+click, Peek and the built-in references panel are **not** recorded. Only Code Trail's own commands are.
- The question is pinned at the top of the **Code Trail** sidebar and in the status bar.
- **Branches:** jumping again from a spot you've already visited adds a new branch there. A spot is a file plus its enclosing symbol, so any line inside `OrderService.place` counts as the same spot.
- **Forks:** "Take me back" goes to the nearest spot above you that has branches, is flagged, or is where you picked between several results. Press it again to keep climbing.
- **Notes and parked questions** appear under their spot. Open parked questions are also collected under *Parked questions*. Tick one off from its inline button.
- Click a spot to go there. If its line has been edited away, the spot is marked **stale** and you're offered its enclosing symbol, rather than being dropped somewhere wrong. Run **Recheck Spots After Edits** to check every spot.
- **Ending a trail** saves your finding. Reopening a trail makes it active again.
- **Search** matches the question, finding, notes, parked questions, symbol names and file paths. Every word must match somewhere.
- **Export** writes Markdown with links relative to the exported file (`path#L42`), which VS Code's preview and GitHub both follow.

## Storage

Trails are JSON files in the extension's workspace storage (`<workspaceStorage>/<id>/local.code-trail/trails/`), so nothing is added to the repo. Each spot stores the file URI, workspace-relative path, enclosing symbol path, line, column, line text and line offset within the symbol. A spot is found again by locating the symbol (choosing among overloads by position), then the line text inside it, ignoring indentation. Without the symbol, or if the line is gone or appears twice at the same distance, the spot is stale. The extension makes no network calls.

## Develop

```bash
npm test                    # unit tests: tree logic, finding spots after edits, symbol naming, search, export
```

```bash
npm run test:integration    # real VS Code + redhat.java: lookups, both call chains, restart, edits
```

The integration run downloads VS Code and the Java extension into `.vscode-test/`. It runs twice on the same profile: phase 1 follows the chains, and phase 2 is a fresh VS Code launch that checks the trails, notes and flags are still there.

`npm run check:lsp:ts` and `JDTLS_HOME=… npm run check:lsp:java` run the step 1 lookups directly against tsserver and Eclipse JDT LS, without VS Code.

Fixtures live in `test-fixtures/workspace` (`java-app`: controller → interface → impl → calculator → tax rules; `ts-app`: TSX component → api → service → pricing → tax).
