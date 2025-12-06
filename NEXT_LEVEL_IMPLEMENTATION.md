# Next Level Dare Implementation - 100% Frontend Compatible

## Overview  
This implementation provides a complete community voting and instant buy system for creating next-level dares after successful dare completion, fully compatible with frontend requirements.

## Database Migration Required
Run the following command to apply the new database schema:
```bash
npx prisma db push
# or for production
npx prisma migrate dev --name add-next-level-dare-system
```

## Features Implemented

### 1. **Database Schema** (`prisma/schema.prisma`)
- `VotingSession` - Manages voting periods for next-level dares
- `NextLevelSubmission` - Community dare proposals 
- `SubmissionVote` - Individual votes on submissions
- `InstantBuy` - Instant purchase system to supersede voting

### 2. **API Endpoints** (`/api/dares/next-level/`)

#### Voting Sessions
- `POST /sessions` - Create voting session (auto-triggered on dare completion)
- `GET /sessions/:sessionId` - Get session details with submissions  
- `GET /sessions` - Get active voting sessions

#### Submissions (Frontend Compatible)
- `POST /submissions` - Submit dare proposal with title, description, rules
- `GET /sessions/:sessionId/submissions?sortBy=newest|most-votes` - Get submissions with sorting
- `GET /submissions/by-dare/:parentDareMint?sortBy=newest|most-votes` - **Frontend primary endpoint**
- `PATCH /submissions/:submissionId/safety-approve` - Moderator approval

#### Voting (Upvote/Downvote Support)
- `POST /votes` - Cast UPVOTE or DOWNVOTE (can change vote)
- `GET /sessions/:sessionId/results` - Get voting results with scores

#### Instant Buy
- `POST /instant-buy` - Submit instant buy with 1.5x funding
- `POST /instant-buy/:id/confirm` - Confirm with transaction signature
- `GET /instant-buy/:id` - Get instant buy status
- `DELETE /instant-buy/:id` - Cancel pending instant buy

### 3. **Services**
- `NextLevelVotingService` - Core voting logic
- `InstantBuyService` - Instant purchase handling  
- `NextLevelScheduler` - Background task processing

### 4. **Automated Flow**
1. **Dare Completion** → Auto-creates `VotingSession`
2. **Background Jobs** → Handle state transitions and timeouts
3. **Winner Selection** → Auto-creates new dare with project funding
4. **Instant Buy** → Can supersede voting with 1.5x payout

## Configuration

Add to your `.env`:
```env
PROJECT_WALLET_ADDRESS=<project_wallet_for_funding_community_winners>
```

## Business Rules Enforced

- **1.5x Rule**: Instant buys must pay 1.5x the previous dare's payout
- **Safety Checks**: All submissions go through existing moderation system
- **One Vote**: Each wallet can only vote once per session
- **Time Windows**: Configurable submission and voting deadlines
- **Winner Logic**: First to 100 votes OR highest votes when time expires

## Frontend Usage Examples

### 1. Check if Next Level Unlocked
```typescript
// Check dare completion status
const response = await fetch(`/api/dares/state/${dareId}`);
const dareData = await response.json();
const isCompleted = dareData.dareState?.dareStatus === 'completed';
```

### 2. Submit Next Level Dare (Frontend Form)
```typescript
// Frontend submission with title, description, rules
await fetch('/api/dares/next-level/submissions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    votingSessionId: 'session-id',
    submitterId: 'wallet-address',
    title: 'Epic Skateboard Challenge',
    description: 'Land a kickflip over 10 stairs',
    rules: 'Must be filmed in one continuous shot, no cuts allowed',
    proposedPayoutSol: 2.5,
    isStreamOnly: false
  })
});
```

### 3. Fetch Submissions for Dropdown Feed
```typescript
// Primary endpoint for frontend - get submissions by completed dare
const response = await fetch(`/api/dares/next-level/submissions/by-dare/${dareId}?sortBy=newest`);
const data = await response.json();

// Switch between sorting modes
const sortByVotes = await fetch(`/api/dares/next-level/submissions/by-dare/${dareId}?sortBy=most-votes`);
```

### 4. Voting (Upvote/Downvote)
```typescript
// Cast upvote
await fetch('/api/dares/next-level/votes', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    submissionId: 'submission-id',
    voterWallet: 'wallet-address',
    voteType: 'UPVOTE'
  })
});

// Change to downvote (allowed)
await fetch('/api/dares/next-level/votes', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    submissionId: 'submission-id',
    voterWallet: 'wallet-address', 
    voteType: 'DOWNVOTE'
  })
});
```

### 5. Safety Status Display
```typescript
// Submissions include safety status
const submissions = data.submissions.filter(sub => {
  return sub.safetyApproved; // Only show approved ones
});

// Show status badges: pending/approved/blocked
submissions.forEach(sub => {
  console.log(`${sub.title}: ${sub.safetyApproved ? 'Approved' : 'Pending'}`);
});
```

## System Integration

The feature integrates seamlessly with existing:
- **Dare creation flow** (reuses DareCreationService)
- **Safety moderation** (reuses Moderator table & validation)
- **Solana transactions** (same wallet/config system)
- **Database structure** (extends existing Dare model)

## Monitoring & Logs

The system logs key events:
- `[NEXT-LEVEL]` - Voting session creation
- `[SCHEDULER]` - Background job execution  
- `[INSTANT-BUY]` - Purchase processing

Monitor for failed voting session creation after dare completion.