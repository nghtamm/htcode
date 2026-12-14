# m1-sample

Sample repo for htcode's M1 done criteria.

The bug in `src/sum.js` is **intentional**: `sum` returns `a - b` instead of `a + b`.
`test/sum.test.js` FAILS because `sum(2, 3)` returns `-1`, not `5`.

Run the test:

```sh
cd fixtures/m1-sample
npm test
```

Restore the bug to reuse the sample repo (run from the htcode root):

```sh
git checkout fixtures/m1-sample
```
