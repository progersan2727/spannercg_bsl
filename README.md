# SpannerCG — форк для кода 1С/BSL

Форк специально адаптирован под код 1С/BSL.

- Индексация BSL (`.bsl`, `.os`, `.osl`), запросов `.sdbl`, EDT (`.mdo`, `Form.form`) и выгрузки конфигуратора (XML метаданных и `Form.xml`).
- Пути EDT и конфигуратора сводятся к одним именам модулей; в граф попадают синонимы метаданных.
- Поиск учитывает кириллические имена.
- Несколько репозиториев в одном контейнере: каждый том — отдельный индекс; MCP показывает `spannercg_list_repos`, запросы требуют `repo`.
- Самодостаточный Docker-образ: при старте индексирует смонтированные деревья в локальный SQLite, без облачного сервиса.
- Актуальный индекс при повторном старте не пересобирается.
- MCP подключается к уже запущенному именованному контейнеру.
- Точный промах по символу (в том числе с `kind` / `file`) возвращает 0.
- `callers` и `impact` доступны на репозитории любого размера.

Code graph for a local codebase, including 1C (BSL). Index a repository, then query symbols, explore call paths, or serve the same graph to an AI agent over MCP.

Local mode stores the graph in SQLite under `.spannercg/` in the indexed tree.

The cloud dependency was removed so a local run does not try to reach a remote graph service and fail. Indexing and MCP work entirely on this machine.

## What to install

**Local CLI**

- Node.js 22.16 or later (`node --version`)
- npm

**Docker**

- Docker Engine or Docker Desktop

## Local launch

From a clone of this repository:

```bash
npm install
npm run build
```

On Windows, if `npm run build` fails on the final `chmod`, run:

```bash
npx tsc
npm run copy-assets
```

Index a codebase and query it:

```bash
node dist/bin/codegraph.js index /absolute/path/to/your-repo
node dist/bin/codegraph.js status /absolute/path/to/your-repo
node dist/bin/codegraph.js query MyProcedure --path /absolute/path/to/your-repo
node dist/bin/codegraph.js explore MyProcedure --path /absolute/path/to/your-repo --no-daemon
```

Refresh after edits:

```bash
node dist/bin/codegraph.js sync /absolute/path/to/your-repo
```

MCP for an agent (stdio):

```bash
node dist/bin/codegraph.js serve --mcp --path /absolute/path/to/your-repo
```

You can put the CLI on `PATH` with `npm link` after the build; then the same commands are `spannercg index`, `spannercg query`, and so on.

`index` writes `.spannercg/` into the target repo. Local SQLite mode does not need `spannercg setup`.

### Connect MCP to Cursor (local CLI)

Index the target repo first. Then add a Cursor MCP server. For this project only, create `.cursor/mcp.json` in the spannercg clone or in the repo you are asking about. `.cursor/` is gitignored, so this file stays on your machine.

```json
{
  "mcpServers": {
    "spannercg": {
      "type": "stdio",
      "command": "node",
      "args": [
        "/absolute/path/to/spannercg/dist/bin/codegraph.js",
        "serve",
        "--mcp",
        "--path",
        "/absolute/path/to/your-repo"
      ],
      "env": {
        "SPANNERCG_MCP_TOOLS": "explore,node,callers,impact"
      }
    }
  }
}
```

Without `SPANNERCG_MCP_TOOLS`, Cursor sees only `spannercg_explore`. The allowlist above also exposes `spannercg_node`, `spannercg_callers`, and `spannercg_impact` on a repo of any size.

Windows paths in JSON need doubled backslashes, for example `D:\\git\\spannercg\\dist\\bin\\codegraph.js`. After `npm link`, `command` can be `spannercg` and `args` can be `["serve", "--mcp", "--path", "/absolute/path/to/your-repo"]`. Restart the Cursor MCP server after saving.

## Docker launch

The image is self-contained. Build it from a clone, mount one or more codebases, and the container indexes every mounted tree on start. You do not run `spannercg index` by hand.

```bash
docker build -t spannercg:local .
```

Linux / macOS:

```bash
docker run -d --name spannercg --restart unless-stopped \
  -v /absolute/path/to/your-repo:/codebase \
  spannercg:local
```

Windows PowerShell:

```powershell
docker run -d --name spannercg --restart unless-stopped `
  -v D:\absolute\path\to\your-repo:/codebase `
  spannercg:local
```

The mount must be writable. The container uses the local SQLite graph only. Indexing runs in a background process, so the container accepts MCP and CLI as soon as it starts. A query to a repository that is still indexing returns that status; other ready repositories answer at the same time. On later starts a complete current index is left unchanged. The image leaves the index watchdog off, because a bind mount can keep the first index silent for more than a minute.

Several repositories: mount each host folder at its own in-container path and list those paths in `SPANNERCG_CODEBASE`, separated by commas. The repository name is the folder name inside the container.

```powershell
docker run -d --name spannercg --restart unless-stopped `
  -v D:\absolute\path\to\repo-a:/repos/repo-a `
  -v D:\absolute\path\to\repo-b:/repos/repo-b `
  -e SPANNERCG_CODEBASE=/repos/repo-a,/repos/repo-b `
  spannercg:local
```

Query the running container:

```bash
docker exec spannercg spannercg repos
docker exec spannercg spannercg query MyProcedure --path /codebase
docker exec spannercg spannercg explore MyProcedure --path /codebase --no-daemon
docker exec spannercg spannercg status /codebase
```

MCP over stdio, attached to the running named container:

```bash
docker exec -i spannercg spannercg serve --mcp --no-watch
```

### Connect MCP to Cursor (Docker)

Build the image and start the named container first. Cursor then talks to that same container over stdio. Put this in Cursor MCP settings or in a local `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "spannercg": {
      "type": "stdio",
      "command": "docker",
      "args": [
        "exec",
        "-i",
        "spannercg",
        "spannercg",
        "serve",
        "--mcp",
        "--no-watch"
      ]
    }
  }
}
```

The container must already be running with the codebase mounts. For several repositories, MCP lists `spannercg_list_repos`, and every query tool requires `repo` with one of those names. A single `/codebase` mount is named `codebase`.

Compose:

```bash
SPANNERCG_HOST_CODEBASE=/absolute/path/to/your-repo docker compose up --build
```

Stop the container with `docker rm -f spannercg`. More Docker flags are in [DOCKER.md](DOCKER.md).

## License

MIT. See [LICENSE](LICENSE).
