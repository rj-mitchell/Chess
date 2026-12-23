// Practice themes offered in the puzzle bank.
// `lichess` is the theme tag in the Lichess puzzle database; `opening` is an opening-family tag.
export const GROUPS = [
  { key: 'tactics', name: 'Tactics' },
  { key: 'mates', name: 'Checkmates' },
  { key: 'endgames', name: 'Endgames' },
  { key: 'openings', name: 'Opening traps' },
];

export const THEMES = [
  // --- Tactics
  { key: 'hanging-piece', group: 'tactics', name: 'Loose pieces', blurb: 'Something is undefended. Spot it and take it.', lichess: 'hangingPiece' },
  { key: 'fork', group: 'tactics', name: 'Forks', blurb: 'One piece attacks two things at once.', lichess: 'fork' },
  { key: 'pin', group: 'tactics', name: 'Pins', blurb: 'A piece that cannot move without losing something behind it.', lichess: 'pin' },
  { key: 'skewer', group: 'tactics', name: 'Skewers', blurb: 'Attack the big piece. Win the one hiding behind it.', lichess: 'skewer' },
  { key: 'discovered-attack', group: 'tactics', name: 'Discovered attacks', blurb: 'Move one piece out of the way and another one fires.', lichess: 'discoveredAttack' },
  { key: 'double-check', group: 'tactics', name: 'Double check', blurb: 'Two pieces give check together. The king has to run.', lichess: 'doubleCheck' },
  { key: 'capture-the-defender', group: 'tactics', name: 'Remove the defender', blurb: 'Take away the guard, then take what it was guarding.', lichess: 'capturingDefender' },
  { key: 'deflection', group: 'tactics', name: 'Deflection', blurb: 'Drag a defender away from its job.', lichess: 'deflection' },
  { key: 'attraction', group: 'tactics', name: 'Decoys', blurb: 'Lure a piece onto a square where it gets hit.', lichess: 'attraction' },
  { key: 'trapped-piece', group: 'tactics', name: 'Trapped pieces', blurb: 'A piece with no safe squares is a piece you can win.', lichess: 'trappedPiece' },
  { key: 'intermezzo', group: 'tactics', name: 'In-between moves', blurb: 'Before you recapture, check for something stronger first.', lichess: 'intermezzo' },
  { key: 'x-ray', group: 'tactics', name: 'X-rays', blurb: 'A piece attacks or defends straight through another piece.', lichess: 'xRayAttack' },
  { key: 'sacrifice', group: 'tactics', name: 'Sacrifices', blurb: 'Give up material now to win more later.', lichess: 'sacrifice' },
  { key: 'defensive-move', group: 'tactics', name: 'Find the defence', blurb: 'You are under attack. Find the one move that holds.', lichess: 'defensiveMove' },
  { key: 'quiet-move', group: 'tactics', name: 'Quiet moves', blurb: 'No check, no capture, but a threat that cannot be stopped.', lichess: 'quietMove' },

  // --- Checkmates
  { key: 'mate-in-1', group: 'mates', name: 'Mate in 1', blurb: 'One move ends the game. Find it.', lichess: 'mateIn1' },
  { key: 'mate-in-2', group: 'mates', name: 'Mate in 2', blurb: 'Force checkmate in two moves.', lichess: 'mateIn2' },
  { key: 'mate-in-3', group: 'mates', name: 'Mate in 3', blurb: 'Three forcing moves to checkmate.', lichess: 'mateIn3' },
  { key: 'back-rank-mate', group: 'mates', name: 'Back-rank mates', blurb: 'The king is stuck behind its own pawns.', lichess: 'backRankMate' },
  { key: 'smothered-mate', group: 'mates', name: 'Smothered mates', blurb: 'A knight mates a king boxed in by its own pieces.', lichess: 'smotheredMate' },
  { key: 'arabian-mate', group: 'mates', name: 'Arabian mates', blurb: 'Rook and knight team up in the corner.', lichess: 'arabianMate' },
  { key: 'anastasia-mate', group: 'mates', name: "Anastasia's mate", blurb: 'Knight and rook trap the king on the edge.', lichess: 'anastasiaMate' },
  { key: 'hook-mate', group: 'mates', name: 'Hook mates', blurb: 'Rook, knight and pawn make a hook around the king.', lichess: 'hookMate' },
  { key: 'dovetail-mate', group: 'mates', name: 'Dovetail mates', blurb: "The queen mates and the king's own pieces block the exits.", lichess: 'dovetailMate' },
  { key: 'boden-mate', group: 'mates', name: "Boden's mate", blurb: 'Two bishops criss-cross to mate the king.', lichess: 'bodenMate' },
  { key: 'kingside-attack', group: 'mates', name: 'Kingside attacks', blurb: 'Break through to a castled king.', lichess: 'kingsideAttack' },

  // --- Endgames
  { key: 'pawn-endgame', group: 'endgames', name: 'Pawn endings', blurb: 'Only kings and pawns. Every tempo counts.', lichess: 'pawnEndgame' },
  { key: 'rook-endgame', group: 'endgames', name: 'Rook endings', blurb: 'The most common endgame of all.', lichess: 'rookEndgame' },
  { key: 'queen-endgame', group: 'endgames', name: 'Queen endings', blurb: 'Checks, forks and racing pawns.', lichess: 'queenEndgame' },
  { key: 'bishop-endgame', group: 'endgames', name: 'Bishop endings', blurb: 'Long diagonals and pawn races.', lichess: 'bishopEndgame' },
  { key: 'knight-endgame', group: 'endgames', name: 'Knight endings', blurb: 'Tricky hops and forks with few pieces left.', lichess: 'knightEndgame' },
  { key: 'promotion', group: 'endgames', name: 'Promotion', blurb: 'Get a pawn to the far side.', lichess: 'promotion' },
  { key: 'advanced-pawn', group: 'endgames', name: 'Dangerous pawns', blurb: 'A pawn close to promoting is a weapon.', lichess: 'advancedPawn' },
  { key: 'zugzwang', group: 'endgames', name: 'Zugzwang', blurb: 'Any move your opponent makes will hurt them.', lichess: 'zugzwang' },

  // --- Opening traps (puzzles from the first moves of real games)
  { key: 'opening-italian', group: 'openings', name: 'Italian Game', blurb: 'Tactics that come up after 1.e4 e5 2.Nf3 Nc6 3.Bc4.', opening: 'Italian_Game' },
  { key: 'opening-ruy-lopez', group: 'openings', name: 'Ruy Lopez', blurb: 'Tactics from 1.e4 e5 2.Nf3 Nc6 3.Bb5.', opening: 'Ruy_Lopez' },
  { key: 'opening-scotch', group: 'openings', name: 'Scotch Game', blurb: 'Tactics from 1.e4 e5 2.Nf3 Nc6 3.d4.', opening: 'Scotch_Game' },
  { key: 'opening-sicilian', group: 'openings', name: 'Sicilian Defence', blurb: 'Tactics from 1.e4 c5.', opening: 'Sicilian_Defense' },
  { key: 'opening-french', group: 'openings', name: 'French Defence', blurb: 'Tactics from 1.e4 e6.', opening: 'French_Defense' },
  { key: 'opening-caro-kann', group: 'openings', name: 'Caro-Kann Defence', blurb: 'Tactics from 1.e4 c6.', opening: 'Caro-Kann_Defense' },
  { key: 'opening-queens-gambit', group: 'openings', name: "Queen's Gambit", blurb: 'Tactics from 1.d4 d5 2.c4.', opening: ['Queens_Gambit_Declined', 'Queens_Gambit_Accepted', 'Slav_Defense'] },
  { key: 'opening-london', group: 'openings', name: 'London System', blurb: 'Tactics from d4 and Bf4 set-ups.', opening: ['London_System', 'Queens_Pawn_Game'] },
];

export const THEME_KEYS = new Set(THEMES.map((t) => t.key));
