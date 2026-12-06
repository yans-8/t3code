export function projectContextPathForRoot(workspaceRoot: string) {
  const root = workspaceRoot.replace(/[\\/]+$/, "");
  return `${root}${/^[A-Za-z]:/.test(root) ? "\\" : "/"}CONTEXT.md`;
}
