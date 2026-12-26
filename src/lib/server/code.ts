/** The code a server sends for signing in. */
export const CODE_LENGTH = 6;

/** "１２３ 456" from a Chinese keyboard or a copied line is 123456 as well. */
export const digitsOf = (typed: string): string => typed.normalize("NFKC").replace(/\D/g, "").slice(0, CODE_LENGTH);
