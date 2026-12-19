# Exact handling of the 64-bit values the contracts write as canonical decimal strings
# (docs/api/conventions.md: a value that can exceed 2^53 - 1 is a string matching
# ^(0|[1-9][0-9]{0,19})$ within the unsigned 64-bit range). jq reads JSON numbers as IEEE doubles,
# exact only up to 2^53 - 1, so these values are compared as strings and never through tonumber
# (DC-SEN-038). Included by the delivery checkers of the lab harness:
#   include "decimal" {search: "./"};    (from a .jq file in this directory)
#   jq -L <this directory> 'include "decimal"; ...'

# The value is a canonical decimal string within the unsigned 64-bit range.
def dec_canonical:
  type == "string" and test("^(0|[1-9][0-9]{0,19})$")
  and (length < 20 or . <= "18446744073709551615");

# The value as a canonical decimal string, or null: the input must already be one.
def dec_strict: if dec_canonical then . else null end;

# A JSON number that is an exact integer in the safe range (0 to 2^53 - 1), as a canonical decimal
# string; null for anything else. For counts, which the convention keeps as numbers, and for the
# 64-bit values of the summaries written before DC-SEN-038 (lab summary 1.1, mock collector
# summary 1), which wrote numbers: a number above the safe range may already have lost precision,
# so it is not accepted.
def dec_of_count:
  if type == "number" and . >= 0 and . == floor and . <= 9007199254740991 then tostring
  else null end;

# A value of a summary written before DC-SEN-038: a canonical string, or a safe-range integer.
def dec_legacy: if dec_canonical then . else dec_of_count end;

# Compares two canonical decimal strings: -1, 0 or 1. Null when either is not canonical.
def dec_cmp($a; $b):
  if ($a | dec_canonical) and ($b | dec_canonical) then
    if ($a | length) != ($b | length) then (if ($a | length) < ($b | length) then -1 else 1 end)
    elif $a == $b then 0
    elif $a < $b then -1
    else 1 end
  else null end;

# A sort key that orders canonical decimal strings numerically (shorter first, then by digits).
def dec_key: [length, .];

# The canonical decimal string one below the input (a canonical string above "0"); null otherwise.
def dec_decrement:
  if dec_canonical and . != "0" then
    (explode | reverse) as $digits
    | (reduce range(0; $digits | length) as $i ({out: [], borrow: 1};
         ($digits[$i] - 48 - .borrow) as $value
         | if $value < 0 then .out += [57] | .borrow = 1
           else .out += [$value + 48] | .borrow = 0 end)
       | .out | reverse | implode)
    | if test("^0+$") then "0" else sub("^0+"; "") end
  else null end;

# The canonical decimal string one above the input; null when the input is not canonical or is
# 2^64 - 1.
def dec_increment:
  if dec_canonical and . != "18446744073709551615" then
    (explode | reverse) as $digits
    | (reduce range(0; $digits | length) as $i ({out: [], carry: 1};
         ($digits[$i] - 48 + .carry) as $value
         | if $value > 9 then .out += [48] | .carry = 1
           else .out += [$value + 48] | .carry = 0 end)
       | (if .carry == 1 then .out += [49] else . end)
       | .out | reverse | implode)
  else null end;
