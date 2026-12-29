import * as path from 'node:path';
import type { AbapChange } from './change';
import { readSpecDraft } from './spec';

export async function readAcceptanceRules(changeDir: string, change: AbapChange) {
	if (change.technicalBasis?.kind !== 'approved-spec') return undefined;
	const { version } = change.technicalBasis;
	if (!/^[a-f0-9]{64}$/.test(version)) throw new Error('验收依据的 Spec 版本无效。');
	const { draft } = await readSpecDraft(path.join(changeDir, 'spec', version + '.draft.json'));
	if (draft.changeId !== change.changeId) throw new Error('验收依据属于另一个 Change。');
	return { version, rules: draft.rules };
}

type AcceptanceRules = NonNullable<Awaited<ReturnType<typeof readAcceptanceRules>>>;
const heading = (id: string, version: string) =>
	'### Rule ' + JSON.stringify(id) + ' · ' + version.slice(0, 12);
const expectedAcceptance = (rule: AcceptanceRules['rules'][number]) =>
	rule.acceptance.replace(/\s+/g, ' ').trim();

export function prepareRuleAcceptance(content: string, { version, rules }: AcceptanceRules) {
	const versionLine = '- Spec version: ' + version;
	const missing = rules.filter(
		(rule) => !content.split(/\r?\n/).includes(heading(rule.id, version)),
	);
	const sections = missing.map((rule) =>
		[
			heading(rule.id, version),
			'- Expected: ' + expectedAcceptance(rule),
			'- Actual: ',
			'- Result: pending',
			'- Evidence reference: ',
		].join('\n'),
	);
	const basis = content.includes(versionLine) ? '' : '\n\n## Rule acceptance\n\n' + versionLine;
	if (!basis && !sections.length) return content;
	return content.trimEnd() + basis + (sections.length ? '\n\n' + sections.join('\n\n') : '') + '\n';
}

export function pendingAcceptanceRules(
	content: string,
	{ version, rules }: AcceptanceRules,
): string[] {
	const lines = content.split(/\r?\n/);
	if (!lines.includes('- Spec version: ' + version)) return rules.map((rule) => rule.id);
	return rules
		.filter((rule) => {
			const title = heading(rule.id, version);
			const start = lines.indexOf(title);
			if (start === -1 || lines.lastIndexOf(title) !== start) return true;
			const end = lines.findIndex((line, index) => index > start && /^#{1,3}\s/.test(line));
			const section = lines.slice(start + 1, end === -1 ? undefined : end);
			const fields = (label: string) =>
				section
					.filter((line) => line.startsWith('- ' + label + ':'))
					.map((line) => line.slice(label.length + 3).trim());
			const expected = fields('Expected');
			const result = fields('Result');
			const actual = fields('Actual');
			const evidence = fields('Evidence reference');
			return (
				expected.length !== 1 ||
				expected[0] !== expectedAcceptance(rule) ||
				result.length !== 1 ||
				result[0] !== 'passed' ||
				actual.length !== 1 ||
				!actual[0] ||
				evidence.length !== 1 ||
				!evidence[0]
			);
		})
		.map((rule) => rule.id);
}
