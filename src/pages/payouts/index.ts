import { Request, Response } from "@elements/app";
import { payoutsPage } from "../../pages";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({ data: payoutsPage(req) });
}
