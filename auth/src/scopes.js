// What an agent may ask for. Shared by every game, so one consent covers the
// player's games on this site. Each game's MCP server enforces them on its
// own tools (Bartenders: docs/mcp.md).
//
// `changes` and `personalData` are Poppy's scope hints (`auth.scope_hints`):
// `changes` is none, reversible or irreversible. An irreversible scope (one
// that sends messages, spends money or can't be undone) starts unticked on
// the consent page unless the agent is verified, and an unverified agent
// asking for it needs an extra confirm. There is none yet; add one here, e.g.
// `games:irreversible`, when a game first needs it.

export const SCOPES = {
  'games:read': {
    label: 'See your games',
    description: 'See the games you play here, the tables you sit at and whose turn it is.',
    changes: 'none',
    personalData: true,
  },
  'games:play': {
    label: 'Play for you',
    description: 'Make moves in your games for you. Moves can be undone in the game, as yours can.',
    changes: 'reversible',
    personalData: false,
  },
};

export const SCOPE_NAMES = Object.keys(SCOPES);

export function isIrreversible(scope) {
  return SCOPES[scope]?.changes === 'irreversible';
}

// For poppy.json: { scopes: { name: description }, scope_hints: { name: { changes, personal_data } } }.
export function poppyAuthScopes() {
  const scopes = {};
  const hints = {};
  for (const [name, s] of Object.entries(SCOPES)) {
    scopes[name] = s.description;
    hints[name] = { changes: s.changes, personal_data: s.personalData };
  }
  return { scopes, scope_hints: hints };
}
