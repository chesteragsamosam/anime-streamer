/** Each public action once, without repeating spelling aliases. */
export const NEON_COMMANDS = [
  ["!challenge", "YourLichessName"], ["!queue", "See who’s next"], ["!leave", "Leave the queue"],
  ["!game", "Get the current game link"], ["!eval", "See the evaluation"], ["!rating", "See Trixie’s ratings"],
  ["!record", "See the session record"], ["!lichess", "Find Trixie on Lichess"], ["!feedback", "YourIdea"],
  ["!commands", "See all commands"],
] as const;
