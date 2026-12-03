// Helper functions to generate and clean 4-letter uppercase room codes.

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // Excludes I and O so codes are easy to read aloud

/**
 * Generates a random 4-letter uppercase room code (e.g. "KMPW").
 */
export function generateRoomCode(randomFn: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    const index = Math.floor(randomFn() * ROOM_ALPHABET.length);
    code += ROOM_ALPHABET[index];
  }
  return code;
}

/**
 * Cleans user-typed input so it only keeps up to 4 uppercase A-Z letters.
 */
export function sanitizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
}

/**
 * Checks whether a string is a valid 4-letter uppercase room code.
 */
export function isValidRoomCode(code: string): boolean {
  return /^[A-Z]{4}$/.test(code);
}
