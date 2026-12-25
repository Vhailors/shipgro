import { articlePages } from "../article";
import { posts, postPath } from "../posts";

const { generateStaticParams, generateMetadata, Page } = articlePages(posts, postPath, <a href="/blog">Blog</a>);
export const dynamicParams = false;
export { generateStaticParams, generateMetadata };
export default Page;
