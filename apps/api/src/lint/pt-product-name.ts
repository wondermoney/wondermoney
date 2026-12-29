/**
 * "na WonderMoney" and the like. "a tua conta WonderMoney" and "a app WonderMoney" are right, and "a"
 * and "esta" count only under a Portuguese key: "a WonderMoney export" is English. Italian says "da
 * WonderMoney". The email templates, the web and the mobile app check their own copy the same way.
 */
const PT_KEY = 'Property:matches([key.name="pt"], [key.value=/^pt(-PT)?$/i], [key.property.name="PT"])';
const IT_KEY = 'Property:matches([key.name="it"], [key.value="it"], [key.property.name="IT"])';
const feminineProduct = (words: string, node = ''): string => [
  `${node} Literal[value=/(^|[^\\p{L}])(${words}) WonderMoney(?!\\p{L})/iu]`,
  `${node} TemplateElement[value.raw=/(^|[^\\p{L}])(${words}) WonderMoney(?!\\p{L})/iu]`,
  `${node} TemplateLiteral:has(> Identifier[name=/^(brand|brandName|instanceName)$/]) > TemplateElement[value.raw=/(^|[^\\p{L}])(${words}) $/iu]`,
].join(', ');

/** A `no-restricted-syntax` entry: the product in the feminine in Portuguese text (CONTRIBUTING.md). */
export const PT_PRODUCT_NAME_SYNTAX = {
  message: 'In Portuguese the product is masculine, "o/no/do/pelo WonderMoney", never feminine (CONTRIBUTING.md).',
  selector: [
    feminineProduct('à|na|pela|numa|duma|nesta|desta'),
    `:matches(${feminineProduct('da')}):not(${IT_KEY} *)`,
    feminineProduct('a|esta', PT_KEY),
  ].join(', '),
};
