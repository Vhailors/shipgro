import { articlePages } from "../../blog/article";
import { guidePath, guides } from "../guides";

const { generateStaticParams, generateMetadata, Page } = articlePages(guides, guidePath, <a href="/blog#guides">Guides</a>);
export const dynamicParams = false;
export { generateStaticParams, generateMetadata };
export default Page;
