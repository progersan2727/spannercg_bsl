# SpannerCG in Docker

Clone this repository, build the image, mount one or more codebases, and the container indexes and serves those graphs on its own. The graph is stored in local SQLite inside each mounted tree (`.spannercg/`). Indexing starts with the container. You do not run it by hand.

The cloud dependency was removed so a local container run does not try to reach a remote graph service and fail. Indexing and MCP work inside the container.

## Build

From the repository root:

```bash
docker build -t spannercg:local .
```

## Run

Replace the host path with the codebase you want indexed. The mount must be writable: the index is written to `.spannercg/` in that tree.

### Linux / macOS

```bash
docker run -d --name spannercg --restart unless-stopped \
  -v /absolute/path/to/your-repo:/codebase \
  -e SPANNERCG_CODEBASE=/codebase \
  spannercg:local
```

### Windows (PowerShell)

```powershell
docker run -d --name spannercg --restart unless-stopped `
  -v D:\absolute\path\to\your-repo:/codebase `
  -e SPANNERCG_CODEBASE=/codebase `
  spannercg:local
```

The container starts serving immediately and indexes in a background process. `spannercg repos` and `spannercg_list_repos` report each repository as `ready`, `indexing`, or `pending`. A query to a ready repository proceeds, including concurrent queries from different agents. A query to a repository that is indexing or pending returns that status instead of waiting on the indexer. A later start indexes only repositories that have no complete current index. Already indexed repositories are left unchanged, so adding a new mount does not rescan the old ones. Set `-e SPANNERCG_REFRESH=1` when a start should sync existing indexes after source edits.

Several repositories: mount each folder separately and pass the in-container paths in `SPANNERCG_CODEBASE`, separated by commas. Each folder is its own repository. The MCP name is the folder name.

```powershell
docker run -d --name spannercg --restart unless-stopped `
  -v D:\absolute\path\to\repo-a:/repos/repo-a `
  -v D:\absolute\path\to\repo-b:/repos/repo-b `
  -e SPANNERCG_CODEBASE=/repos/repo-a,/repos/repo-b `
  spannercg:local
```

Query the graph:

```bash
docker exec spannercg spannercg repos
docker exec spannercg spannercg query hello --path /codebase
docker exec spannercg spannercg explore hello --path /codebase --no-daemon
docker exec spannercg spannercg status /codebase
```

Stop:

```bash
docker rm -f spannercg
```

### Compose

```bash
# Linux / macOS
SPANNERCG_HOST_CODEBASE=/absolute/path/to/your-repo docker compose up --build

# Windows PowerShell
$env:SPANNERCG_HOST_CODEBASE = "D:\absolute\path\to\your-repo"
docker compose up --build
```

### MCP (stdio)

MCP is a stdio server. Attach it to the already running named container. Do not start a second container for each editor session:

```bash
docker exec -i spannercg spannercg serve --mcp --no-watch
```

The image sets `SPANNERCG_MCP_TOOLS=explore,node,callers,impact,list_repos`, so MCP lists `spannercg_explore`, `spannercg_node`, `spannercg_callers`, `spannercg_impact`, and `spannercg_list_repos`. Call `spannercg_list_repos`, then pass `repo` on every query. A single `/codebase` mount is named `codebase`. Cursor setup is in [README.md](README.md).

The running container indexes the mounted repositories in the background when it starts. MCP and CLI do not wait for that pass to finish. A one-shot index is still available:

```bash
docker run --rm \
  -v /absolute/path/to/your-repo:/codebase \
  spannercg:local index
```

Skip indexing on start with `-e SPANNERCG_SKIP_INDEX=1` only when the index is already current.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `SPANNERCG_CODEBASE` | `/codebase` | One in-container path, or several comma-separated paths. Each path is a separate repository |
| `SPANNERCG_REQUIRE_MOUNT` | `1` | Set to `0` only if the codebase is copied into the image instead of mounted |
| `SPANNERCG_SKIP_INDEX` | unset | Set to `1` to skip indexing at start |
| `SPANNERCG_REFRESH` | unset | Set to `1` to sync already indexed repositories on start |
| `SPANNERCG_NO_DAEMON` | `1` | Serve in-process; do not spawn a background daemon |
| `SPANNERCG_NO_WATCH` | `1` | Disable the file watcher (bind mounts, especially on Docker Desktop) |
| `SPANNERCG_NO_WATCHDOG` | `1` | Leave the index watchdog off. On a bind mount the first index can stay silent for more than 60 seconds before the database file grows. Set to `0` to turn the watchdog back on |
| `SPANNERCG_MCP_TOOLS` | `explore,node,callers,impact,list_repos` | MCP tools listed to the agent |

Container commands: `serve` (default), `index`, `mcp`, or any `spannercg` CLI argument list.
