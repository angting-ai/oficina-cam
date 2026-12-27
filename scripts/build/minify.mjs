import {transformSync} from 'esbuild';

// Names stay as written. The browser checks and the workers reach them through
// the page scope, and a stack trace from a user still names the function.
export function minify(source,loader='js'){
 return transformSync(source,{loader,charset:'utf8',legalComments:'inline',
  minifyWhitespace:true,minifySyntax:true,minifyIdentifiers:false}).code;
}
