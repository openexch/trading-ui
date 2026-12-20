.PHONY: test fast full
test fast:
	npm test

full: test
	npm run build
