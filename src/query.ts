/* How billing's list pages read the query of a request: the text that is
   searched for, the status that is kept and the page. */

import { Request } from "@elements/app";

/** The value of a query parameter, the first when it is given more than once, or "" when it is not given. */
export function queryValue(req: Request, name: string): string {
  const value = (req.query ?? {})[name];

  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** The page a query asks for, or 1 when it names none. */
export function queryPage(req: Request): number {
  return Number(queryValue(req, "page")) || 1;
}

/** The member of an enum of words that a query names, or undefined when it names none. */
export function queryMember<Member extends string>(req: Request, name: string, members: Record<string, Member>): Member | undefined {
  const word = queryValue(req, name);

  return Object.values(members).find((member) => member === word);
}
