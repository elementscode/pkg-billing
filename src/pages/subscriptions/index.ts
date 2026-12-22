import { Request, Response } from "@elements/app";
import { subscriptionsPage } from "../../pages";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({ data: subscriptionsPage(req) });
}
