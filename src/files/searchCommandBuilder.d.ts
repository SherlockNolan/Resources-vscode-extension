/** ripgrep / fd / xargs flavor classification from `--version` output. */
export type ToolFlavor = 'gnu' | 'other' | 'unknown';
/** Operating-system family of the remote server (from `uname -s`). */
export type ServerOS = 'linux' | 'darwin' | 'bsd' | 'windows' | 'unknown';
/** Which concrete tool a built command invokes — drives parsing + fallback. */
export type SearchTool = 'grep' | 'rg' | 'find' | 'fd' | 'xargs-grep' | 'locate' | 'mdfind';
/**
 * Capabilities + fingerprint of a remote server's search tooling, discovered by
 * a single probe exec and cached for the connection lifetime. A tool whose path
 * is `undefined` is either absent or was marked degraded after a runtime failure.
 */
export interface RemoteSearchTools {
    os: ServerOS;
    /** CPU count from `nproc`; used to size `xargs -P` and clamp the worker pool. */
    nproc: number;
    grepFlavor: ToolFlavor;
    xargsFlavor: ToolFlavor;
    rg?: string;
    fd?: string;
    plocate?: string;
    locate?: string;
    mdfind?: string;
    /** Epoch ms when the probe completed (diagnostics only). */
    detectedAt?: number;
    /** Tool names disabled after a runtime failure (diagnostics only). */
    degraded?: string[];
}
/**
 * Conservative profile used when native tools are off or detection failed.
 * grepFlavor 'gnu' keeps the byte-for-byte legacy grep command (the safe default
 * that has shipped for every release to date).
 */
export declare const LEGACY_TOOLS: RemoteSearchTools;
export interface ContentSearchOpts {
    pattern: string;
    searchPaths: string[];
    caseSensitive: boolean;
    regex: boolean;
    wholeWord: boolean;
    /** Raw comma-separated include globs (e.g. "*.ts, *.js"). */
    filePattern: string;
    /** Raw comma-separated exclude globs (e.g. "node_modules, *.log"). */
    excludePattern: string;
    /** Already-validated positive integer, or 0 for unlimited. */
    maxResults: number;
}
export interface FilenameSearchOpts {
    pattern: string;
    searchPaths: string[];
    caseSensitive: boolean;
    excludePattern: string;
    maxResults: number;
    findType: 'f' | 'd' | 'both';
}
export interface BuiltSearchCommand {
    command: string;
    tool: SearchTool;
    /**
     * True for rg / fd / xargs-grep / locate / mdfind — commands that may fail at
     * runtime in a way the legacy tier would not (missing flag, broken binary).
     * Native commands leave stderr UN-redirected so the caller can detect a silent
     * failure (exit!=0, 0 results + stderr) and re-run the legacy command once.
     */
    isNative: boolean;
    /**
     * Content-parser hardening: when true, drop output lines whose second field is
     * not a number. ripgrep can print "path: binary file matches" notes that grep
     * -I silently skips; without this guard those would parse as bogus results.
     */
    requireLineNumber: boolean;
}
/**
 * Escape a string for embedding inside single quotes in a POSIX shell. Single
 * quotes prevent ALL expansion; the only character needing care is the single
 * quote itself, closed and reopened as '\''. This is the project-wide convention
 * for every remote command (moved verbatim from SSHConnection.searchFiles).
 */
export declare function escapeForSingleQuotes(str: string): string;
/** Validate maxResults: positive integer, or 0 for unlimited. */
export declare function validateMaxResults(maxResults: number): number;
/**
 * Decide whether a content grep can safely run under `LC_ALL=C`, which skips
 * UTF-8 decoding and is materially faster on large inputs. ONLY safe when the
 * result set is provably unchanged:
 *   - NOT regex: in C locale, `.`/character classes change meaning on multibyte
 *     text and could MISS matches.
 *   - query is pure ASCII: a multibyte query byte-matches differently per locale.
 *   - case-sensitive OR no alphabetic chars: GNU grep -i Unicode-case-folds in a
 *     UTF-8 locale (e.g. U+212A KELVIN matches 'k'); C locale would silently drop
 *     such lines. Case-sensitive ASCII fixed-string search is byte-identical
 *     because UTF-8 is self-synchronizing.
 */
export declare function shouldUseCLocale(query: string, caseSensitive: boolean, regex: boolean): boolean;
export declare function buildContentSearchCommand(opts: ContentSearchOpts, tools: RemoteSearchTools, forceLegacy?: boolean): BuiltSearchCommand;
export declare function buildFilenameSearchCommand(opts: FilenameSearchOpts, tools: RemoteSearchTools, forceLegacy?: boolean): BuiltSearchCommand;
/**
 * Build an indexed filename lookup. The server-side `grep -F` only cuts transfer;
 * the CALLER must still anchor results with `startsWith(basePath + '/')` because
 * plocate/mlocate substring-vs-glob semantics differ. Stale by design — caller
 * surfaces the database age. Returns null if no locate tool is present.
 */
export declare function buildLocateCommand(basePath: string, pattern: string, caseSensitive: boolean, maxResults: number, tools: RemoteSearchTools): BuiltSearchCommand | null;
/**
 * Best-effort command to read the locate database mtime (ISO-ish), so the UI can
 * show how stale the index is. Tries plocate's DB then mlocate's. Empty output
 * when neither exists — caller treats that as "unknown age".
 */
export declare function buildIndexStalenessCommand(): string;
/**
 * One POSIX/busybox-safe command that fingerprints the server's search tooling:
 * tool paths, grep/xargs flavor, OS, and CPU count. Tolerant of missing tools.
 */
export declare function buildToolProbeCommand(): string;
/**
 * Parse buildToolProbeCommand() output into a RemoteSearchTools profile. Never
 * throws — unrecognized / partial / garbage output yields conservative defaults.
 */
export declare function parseToolProbeOutput(stdout: string): RemoteSearchTools;
/**
 * Pure decision: should a failed native command fall back to the legacy command?
 *   - exec/spawn error → yes.
 *   - 0 results AND stderr present → yes (the "silent exit 2" class, e.g. busybox
 *     grep choking on --include).
 *   - 0 results AND clean stderr → NO (genuinely no matches; re-running would
 *     double server load for nothing — LITE).
 *   - user aborted → NO.
 */
export declare function shouldFallbackToLegacy(input: {
    resultCount: number;
    stderrText: string;
    aborted: boolean;
    execError: boolean;
}): boolean;
/** Build a short, human label for the strategy chosen — for diagnostic logs. */
export declare function describeStrategy(tool: SearchTool, tools: RemoteSearchTools): string;
//# sourceMappingURL=searchCommandBuilder.d.ts.map