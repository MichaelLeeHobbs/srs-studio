export function randomString(length: number, alphabet: string): string {
  if (alphabet.length < 2 || alphabet.length > 256) {
    throw new RangeError('alphabet must have 2 to 256 characters');
  }
  // Rejection sampling: bytes at or above the largest multiple of the alphabet size would bias the result.
  const limit = 256 - (256 % alphabet.length);
  let result = '';
  while (result.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
    for (const byte of bytes) {
      if (byte < limit && result.length < length) {
        result += alphabet.charAt(byte % alphabet.length);
      }
    }
  }
  return result;
}
