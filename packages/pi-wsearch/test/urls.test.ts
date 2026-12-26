import { describe, expect, test } from 'bun:test';
import { isPrivateHost, validateUrl } from '../src/urls';

describe('url guard', () => {
	test('rejects private hosts by default and bad schemes', () => {
		expect(() => validateUrl('http://127.0.0.1:3999/docs', false)).toThrow(/private/);
		expect(() => validateUrl('file:///etc/passwd', true)).toThrow(/protocol/);
	});
	test('SSRF guard canonicalizes IPv6, mapped, and obfuscated forms', () => {
		// bracketed IPv6 that URL keeps in brackets (the old gate never matched)
		expect(isPrivateHost('[::1]')).toBe(true);
		expect(isPrivateHost('[fd00::1]')).toBe(true);
		expect(isPrivateHost('[fe80::1]')).toBe(true);
		expect(isPrivateHost('[2001:db8::1]')).toBe(false);
		// full-form loopback normalizes to ::1 via URL in validateUrl, and here too
		expect(isPrivateHost('0:0:0:0:0:0:0:1')).toBe(true);
		expect(isPrivateHost('[0:0:0:0:0:0:0:1]')).toBe(true);
		// IPv4-mapped IPv6: hex-encoded v4 tail
		expect(isPrivateHost('[::ffff:7f00:1]')).toBe(true); // 127.0.0.1
		expect(isPrivateHost('[::ffff:a00:1]')).toBe(true); // 10.0.0.1
		expect(isPrivateHost('[::ffff:cb00:7107]')).toBe(false); // 203.0.113.7, public
		expect(isPrivateHost('[::1.2.3.4]')).toBe(false); // dotted form, public
		// IPv4-compatible shorthand WHATWG serializes from ::a.b.c.d, e.g. ::127.0.0.1
		expect(isPrivateHost('[::7f00:1]')).toBe(true); // ::127.0.0.1
		expect(isPrivateHost('[::a00:1]')).toBe(true); // ::10.0.0.1
		expect(isPrivateHost('[::cb00:7107]')).toBe(false); // ::203.0.113.7, public
		// dotted-shorthand/obfuscated IPv4 (WHATWG already normalizes; guard catches)
		expect(isPrivateHost('2130706433')).toBe(true); // 127.0.0.1 decimal
		expect(isPrivateHost('0x7f.0.0.1')).toBe(true);
		expect(isPrivateHost('127.1')).toBe(true);
		expect(isPrivateHost('169.254.5.5')).toBe(true);
		expect(isPrivateHost('8.8.8.8')).toBe(false);
		expect(isPrivateHost('example.com')).toBe(false);
	});
	test('validateUrl rejects the hostile-url classics end to end', () => {
		expect(() => validateUrl('http://[::1]/admin')).toThrow(/private/);
		expect(() => validateUrl('http://[::ffff:7f00:1]/')).toThrow(/private/);
		expect(() => validateUrl('http://2130706433/')).toThrow(/private/);
		expect(() => validateUrl('http://0x7f.0.0.1/')).toThrow(/private/);
		expect(() => validateUrl('http://127.1/')).toThrow(/private/);
		expect(() => validateUrl('https://8.8.8.8/')).not.toThrow();
	});
});
