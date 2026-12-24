// typescript-eslint needs TypeScript's classic compiler API, which TypeScript 7 no longer ships
// (https://github.com/typescript-eslint/typescript-eslint/issues/10940). The project compiles with
// TS 7; while ESLint runs, `require('typescript')` resolves to the side-by-side TS 6 package instead.
// Remove this file, and the --require in the lint script, once typescript-eslint supports TS 7.
const Module = require('node:module');

const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
	const redirected =
		request === 'typescript' || request.startsWith('typescript/')
			? '@typescript/typescript6' + request.slice('typescript'.length)
			: request;
	return resolve.call(this, redirected, ...rest);
};
