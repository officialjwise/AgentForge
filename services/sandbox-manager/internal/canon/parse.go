package canon

import (
	"strconv"
	"unicode/utf16"
	"unicode/utf8"
)

// Parse reads one JSON document strictly. What encoding/json accepts or repairs (duplicate member
// names, invalid UTF-8, lone surrogates, numbers out of range) is refused here, because two inputs
// must never share one hash.
func Parse(document []byte) (any, error) {
	if len(document) > MaxDocument {
		return nil, fail("json_document_too_large")
	}
	if len(document) >= 3 && string(document[:3]) == "\xef\xbb\xbf" {
		return nil, fail("json_byte_order_mark")
	}
	p := parser{in: document}
	p.space()
	v, err := p.value(0)
	if err != nil {
		return nil, err
	}
	p.space()
	if p.at < len(p.in) {
		return nil, fail("json_trailing_data")
	}
	return v, nil
}

type parser struct {
	in []byte
	at int
}

func (p *parser) space() {
	for p.at < len(p.in) {
		switch p.in[p.at] {
		case ' ', '\t', '\n', '\r':
			p.at++
		default:
			return
		}
	}
}

// next returns the byte at the cursor, or an error at the end of the input.
func (p *parser) next() (byte, error) {
	if p.at == len(p.in) {
		return 0, fail("json_unexpected_end")
	}
	return p.in[p.at], nil
}

func (p *parser) value(depth int) (any, error) {
	c, err := p.next()
	if err != nil {
		return nil, err
	}
	switch {
	case c == '{':
		return p.object(depth)
	case c == '[':
		return p.array(depth)
	case c == '"':
		return p.text()
	case c == 't':
		return true, p.literal("true")
	case c == 'f':
		return false, p.literal("false")
	case c == 'n':
		return nil, p.literal("null")
	case c == '-' || c >= '0' && c <= '9':
		return p.number()
	}
	return nil, fail("json_invalid_syntax")
}

func (p *parser) literal(word string) error {
	for i := range len(word) {
		c, err := p.next()
		if err != nil {
			return err
		}
		if c != word[i] {
			return fail("json_invalid_syntax")
		}
		p.at++
	}
	return nil
}

func (p *parser) number() (any, error) {
	start := p.at
	if p.in[p.at] == '-' {
		p.at++
	}
	c, err := p.next()
	if err != nil {
		return nil, err
	}
	digits := p.at
	for p.at < len(p.in) && p.in[p.at] >= '0' && p.in[p.at] <= '9' {
		p.at++
	}
	if p.at == digits || c == '0' && p.at-digits > 1 {
		return nil, fail("json_invalid_number")
	}
	if p.at < len(p.in) {
		switch p.in[p.at] {
		case '.':
			return nil, fail("json_number_fraction")
		case 'e', 'E':
			return nil, fail("json_number_exponent")
		}
	}
	n, err := strconv.ParseInt(string(p.in[start:p.at]), 10, 64)
	if err != nil || n > maxInteger || n < -maxInteger {
		return nil, fail("json_number_out_of_range")
	}
	return n, nil
}

func (p *parser) array(depth int) (any, error) {
	if depth == MaxDepth {
		return nil, fail("json_depth_exceeded")
	}
	p.at++
	list := []any{}
	p.space()
	if c, err := p.next(); err != nil {
		return nil, err
	} else if c == ']' {
		p.at++
		return list, nil
	}
	for {
		p.space()
		v, err := p.value(depth + 1)
		if err != nil {
			return nil, err
		}
		list = append(list, v)
		more, err := p.separator(']')
		if err != nil {
			return nil, err
		}
		if !more {
			return list, nil
		}
	}
}

func (p *parser) object(depth int) (any, error) {
	if depth == MaxDepth {
		return nil, fail("json_depth_exceeded")
	}
	p.at++
	members := map[string]any{}
	p.space()
	if c, err := p.next(); err != nil {
		return nil, err
	} else if c == '}' {
		p.at++
		return members, nil
	}
	for {
		p.space()
		if c, err := p.next(); err != nil {
			return nil, err
		} else if c != '"' {
			return nil, fail("json_invalid_syntax")
		}
		name, err := p.text()
		if err != nil {
			return nil, err
		}
		if _, exists := members[name]; exists {
			return nil, fail("json_duplicate_key")
		}
		p.space()
		if err := p.literal(":"); err != nil {
			return nil, err
		}
		p.space()
		if members[name], err = p.value(depth + 1); err != nil {
			return nil, err
		}
		more, err := p.separator('}')
		if err != nil {
			return nil, err
		}
		if !more {
			return members, nil
		}
	}
}

// separator reads a comma, or the end of the array or object.
func (p *parser) separator(end byte) (more bool, err error) {
	p.space()
	c, err := p.next()
	if err != nil {
		return false, err
	}
	if c != ',' && c != end {
		return false, fail("json_invalid_syntax")
	}
	p.at++
	return c == ',', nil
}

func (p *parser) text() (string, error) {
	p.at++
	var out []byte
	for {
		c, err := p.next()
		if err != nil {
			return "", err
		}
		switch {
		case c == '"':
			p.at++
			return string(out), nil
		case c < 0x20:
			return "", fail("json_control_character")
		case c == '\\':
			r, err := p.escape()
			if err != nil {
				return "", err
			}
			out = utf8.AppendRune(out, r)
		default:
			r, size := utf8.DecodeRune(p.in[p.at:])
			if r == utf8.RuneError && size == 1 {
				return "", fail("json_invalid_utf8")
			}
			out = append(out, p.in[p.at:p.at+size]...)
			p.at += size
		}
		if len(out) > MaxString {
			return "", fail("json_string_too_long")
		}
	}
}

func (p *parser) escape() (rune, error) {
	p.at++
	c, err := p.next()
	if err != nil {
		return 0, err
	}
	p.at++
	switch c {
	case '"', '\\', '/':
		return rune(c), nil
	case 'b':
		return '\b', nil
	case 'f':
		return '\f', nil
	case 'n':
		return '\n', nil
	case 'r':
		return '\r', nil
	case 't':
		return '\t', nil
	case 'u':
	default:
		return 0, fail("json_invalid_escape")
	}
	high, err := p.hex4()
	if err != nil {
		return 0, err
	}
	if !utf16.IsSurrogate(high) {
		return high, nil
	}
	if high >= 0xdc00 || p.at+1 >= len(p.in) || p.in[p.at] != '\\' || p.in[p.at+1] != 'u' {
		return 0, fail("json_lone_surrogate")
	}
	p.at += 2
	low, err := p.hex4()
	if err != nil {
		return 0, err
	}
	r := utf16.DecodeRune(high, low)
	if r == utf8.RuneError {
		return 0, fail("json_lone_surrogate")
	}
	return r, nil
}

func (p *parser) hex4() (rune, error) {
	if len(p.in)-p.at < 4 {
		return 0, fail("json_unexpected_end")
	}
	n, err := strconv.ParseUint(string(p.in[p.at:p.at+4]), 16, 16)
	if err != nil {
		return 0, fail("json_invalid_escape")
	}
	p.at += 4
	return rune(n), nil
}
