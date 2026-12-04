export interface XmlElement {
  name: string;
  attributes: Record<string, string | undefined>;
  children: XmlElement[];
  text: string;
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);|&/g, (_, entity: string | undefined) => {
    if (entity?.startsWith("#x")) return String.fromCodePoint(parseInt(entity.slice(2), 16));
    if (entity?.startsWith("#")) return String.fromCodePoint(Number(entity.slice(1)));
    if (entity && Object.hasOwn(entities, entity)) return entities[entity];
    throw new Error("undefined XML entity");
  });
}

export function parseXml(source: string): XmlElement {
  const xml = source.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([\w.:-]+)\s*>|<([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/y;
  const attribute = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;

  while (token.lastIndex < xml.length) {
    const match = token.exec(xml);
    if (!match) throw new Error("invalid XML token");
    const [, cdata, closeName, openName, attributes, selfClosing, text] = match;
    const parent = stack.at(-1);
    if (openName) {
      const element: XmlElement = {
        name: openName,
        attributes: Object.create(null),
        children: [],
        text: "",
      };
      for (const [, key, doubleQuoted, singleQuoted] of attributes.matchAll(attribute)) {
        element.attributes[key] = decodeEntities((doubleQuoted ?? singleQuoted).replace(/[\t\n]/g, " "));
      }
      if (parent) parent.children.push(element);
      else if (root) throw new Error("multiple XML roots");
      else root = element;
      if (!selfClosing) stack.push(element);
    } else if (closeName) {
      if (stack.pop()?.name !== closeName) throw new Error("mismatched XML tag");
    } else if (cdata !== undefined || text !== undefined) {
      if (parent) parent.text += cdata ?? decodeEntities(text);
      else if (cdata !== undefined || text.trim()) throw new Error("text outside the XML root");
    }
  }

  if (!root || stack.length) throw new Error("incomplete XML");
  return root;
}

export function children(element: XmlElement | undefined, name: string): XmlElement[] {
  return element?.children.filter(child => child.name.split(":").at(-1) === name) ?? [];
}

export function child(element: XmlElement | undefined, name: string): XmlElement | undefined {
  return children(element, name)[0];
}
