// Signature V4: checked against the GET Object example in AWS's S3 documentation
// ("Signature Calculations for the Authorization Header", example: GET Object).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sign,s3FromEnv} from '../shared/backend/s3.js';

test('Signature V4 matches the AWS S3 documentation example', ()=>{
  const h=sign({method:'GET',url:'https://examplebucket.s3.amazonaws.com/test.txt',
    headers:{range:'bytes=0-9','x-amz-content-sha256':'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'},
    accessKeyId:'AKIAIOSFODNN7EXAMPLE',secretAccessKey:'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region:'us-east-1',now:new Date('2013-05-24T00:00:00Z')});
  assert.equal(h.authorization,'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, '+
    'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
});

test('off-site backup is off until bucket and keys are set', ()=>{
  assert.equal(s3FromEnv({}),null);
  assert.equal(s3FromEnv({BACKUP_S3_BUCKET:'b',BACKUP_S3_ACCESS_KEY_ID:'k'}),null);
  const c=s3FromEnv({BACKUP_S3_BUCKET:'b',BACKUP_S3_ACCESS_KEY_ID:'k',BACKUP_S3_SECRET_ACCESS_KEY:'s',BACKUP_S3_ENDPOINT:'https://acct.r2.cloudflarestorage.com/',BACKUP_S3_REGION:'auto'});
  assert.equal(c.endpoint,'https://acct.r2.cloudflarestorage.com');
  assert.equal(c.prefix,'yyc/');
  assert.equal(s3FromEnv({BACKUP_S3_BUCKET:'b',BACKUP_S3_ACCESS_KEY_ID:'k',BACKUP_S3_SECRET_ACCESS_KEY:'s'}).endpoint,'https://s3.us-east-1.amazonaws.com');
});
