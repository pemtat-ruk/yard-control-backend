import type { CrmListedCustomer } from '../../crm/crm.client.js';
import { isSameCustomer, labelCustomers } from './import-customers.js';

const person = (
  fullName: string,
  phone: string,
  laborCardNo: string | null = null,
): CrmListedCustomer => ({
  fullName,
  phone,
  laborCardNo,
  coatNo: null,
  onlineOaDmp: null,
  onlineOaInse: null,
});
const labelsOf = (customers: CrmListedCustomer[]) =>
  labelCustomers(customers).map(({ label, phone }) => [label, phone]);

describe('labelCustomers', () => {
  it('keeps a unique name as it is', () => {
    expect(labelsOf([person('  สมชาย   ใจดี ', '0811111111')])).toEqual([
      ['สมชาย ใจดี', '0811111111'],
    ]);
  });

  it('adds the end of the phone number to every person who shares a name', () => {
    expect(
      labelsOf([
        person('สมชาย ใจดี', '0811114501'),
        person('สมชาย ใจดี', '0822227777'),
      ]),
    ).toEqual([
      ['สมชาย ใจดี (4501)', '0811114501'],
      ['สมชาย ใจดี (7777)', '0822227777'],
    ]);
  });

  it('uses the full phone, then the card, when shorter suffixes still repeat', () => {
    const labels = labelsOf([
      person('A B', '0811114501', 'CG1'),
      person('a b', '0822224501', 'CG2'),
      person('A B', '0822224501', 'CG3'),
    ]).map(([label]) => label);
    expect(labels).toEqual(['A B (0811114501)', 'a b (CG2)', 'A B (CG3)']);
  });

  it('never reuses the label of someone whose real name looks like a suffix', () => {
    const labels = labelsOf([
      person('สมชาย (4501)', '0800000001'),
      person('สมชาย', '0811114501'),
      person('สมชาย', '0822227777'),
    ]).map(([label]) => label);
    expect(new Set(labels).size).toBe(3);
    expect(labels).toContain('สมชาย (0811114501)');
  });

  it('leaves out people Excel could not tell apart, and unusable rows', () => {
    expect(
      labelsOf([
        person('ซ้ำ', '0811111111'),
        person('ซ้ำ', '0811111111'),
        person('', '0822222222'),
        person('เบอร์ผิด', '12'),
      ]),
    ).toEqual([]);
  });

  it('removes characters that Excel treats as wildcards', () => {
    expect(labelsOf([person('สม*ชาย?', '0811111111')])).toEqual([
      ['สม ชาย', '0811111111'],
    ]);
  });
});

describe('isSameCustomer', () => {
  const customer = {
    name: 'สมชาย  ใจดี',
    phone: '0811114501',
    laborCardNo: 'CG000001',
  };

  it('accepts the name with or without its own suffix', () => {
    for (const label of [
      'สมชาย ใจดี',
      'สมชาย ใจดี (4501)',
      'สมชาย ใจดี (0811114501)',
      'สมชาย ใจดี (cg000001)',
    ]) {
      expect(isSameCustomer(label, customer)).toBe(true);
    }
  });

  it('refuses another person, even one who has the same name', () => {
    expect(isSameCustomer('สมหญิง ใจดี', customer)).toBe(false);
    expect(isSameCustomer('สมชาย ใจดี (7777)', customer)).toBe(false);
  });

  it('does not ignore Thai tone marks', () => {
    expect(isSameCustomer('แก้ว', { ...customer, name: 'แกว' })).toBe(false);
  });

  it('still matches the label of a very long name', () => {
    const name = 'ก'.repeat(200);
    const [first] = labelCustomers([
      person(name, '0811114501'),
      person(name, '0822227777'),
    ]);
    expect(
      isSameCustomer(first.label, {
        name,
        phone: first.phone,
        laborCardNo: '',
      }),
    ).toBe(true);
  });

  it('accepts a real name that ends with brackets', () => {
    expect(
      isSameCustomer('สมชาย (โก้)', { ...customer, name: 'สมชาย (โก้)' }),
    ).toBe(true);
  });
});
