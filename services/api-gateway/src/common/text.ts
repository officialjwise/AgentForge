// Characters that nobody sees but that change how the text around them reads: control characters,
// line separators and the marks that turn the reading direction around. For a regular expression.
export const unseen = "\\u0000-\\u001f\\u007f-\\u009f\\u2028-\\u202e\\u2066-\\u2069";
