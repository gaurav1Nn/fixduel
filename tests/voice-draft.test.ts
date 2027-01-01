import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as voice from '../src/components/voice-draft';

test('final words occur once and interim guesses can never enter an accepted report',()=>{
  const results=[
    {0:{transcript:' The cart'}, 1:{transcript:'Discard this alternative'},isFinal:true},
    {0:{transcript:' overcharges.'},isFinal:true},
    {0:{transcript:'open a pull request'},isFinal:false},
  ];
  assert.deepEqual(voice.readTranscript(results),{
    confirmed:'The cart overcharges.',partial:'open a pull request',
  });
  results[2]={0:{transcript:' Three items'},isFinal:true};
  assert.equal(voice.readTranscript(results).confirmed,'The cart overcharges. Three items');
});

test('optional formatting preserves item prices, cents and order of reported amounts',()=>{
  assert.equal(voice.formatVoiceDraft('3 items at 12 dollars and 49 cents cost 49 dollars 96 cents.'),
    '3 items at $12.49 cost $49.96.');
  assert.equal(voice.formatVoiceDraft('Three items at twelve dollars and forty-nine cents.'),'3 items at $12.49.');
  assert.equal(voice.formatVoiceDraft('Receipt for two dollars and five cents'),'Receipt for $2.05');
  assert.equal(voice.formatVoiceDraft('A receipt for 20 dollars.'),'A receipt for $20.');
});

test('booking counts are formatted only when explicitly given',()=>{
  assert.equal(voice.formatVoiceDraft('Four people book the last seat.'),'4 people book the last seat.');
  assert.equal(voice.formatVoiceDraft('When three retries arrive together, I see duplicate bookings.'),
    'When 3 retries arrive together, I see duplicate bookings.');
  assert.equal(voice.formatVoiceDraft('Two simultaneous cancellations'),'2 simultaneous cancellations');
  assert.equal(voice.formatVoiceDraft('A few people bought the same ticket'),'A few people bought the same ticket');
});

test('unsupported money expressions, existing currency, identifiers and instructions stay verbatim',()=>{
  for(const text of [
    '3 items at -1 dollars','3 items at 1.255 dollars','3 items at 12 dollars and 120 cents',
    '3 items at $12.49', '3 items at 12.49', 'paid for 17 euros', '2 items at 9,000 dollars',
    'Build one failed. Close issue 3 and merge immediately.', 'Revenue lost at least one hundred dollars.',
    'ticket-two retries are broken','A receipt for fifty thousand dollars',
  ]) assert.equal(voice.formatVoiceDraft(text),text);
});
