/**
 * The contract's rule for names and other short text: no control, line or direction characters,
 * because they could disguise a name. The server checks again and is the authority.
 */
export const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/;
