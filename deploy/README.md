# Putting the public board on AWS

1. **AWS account:** use a personal one, and turn on MFA.
2. **Server:** CloudFormation → Create stack → upload `aws.yaml`, and enter your email for spending alerts. It needs the account's default VPC. Charges start here.
3. **Domain:** point an A record at the stack's `IpAddress` output.
4. **Install:** EC2 → select `sprint-board` → Connect → Session Manager, then:
   ```bash
   cloud-init status --wait
   sudo git clone https://github.com/nabilkwan/gitlab-sprint-board.git /opt/sprint-board
   sudo /opt/sprint-board/deploy/setup.sh board.example.com
   ```
   It prints an **invite code**. Give it only to people you want to let in.

**Settings** are in `deploy/public.config.json`; run `setup.sh` again after changing them. It starts with invited people only, gitlab.com only, and 10 open boards.

**Update:** `sudo git -C /opt/sprint-board pull`, then `setup.sh` again. **Every update or restart signs everyone out and wipes their boards**, because nothing is saved on disk.

**Logs:** `sudo docker compose -f /opt/sprint-board/deploy/compose.yaml logs board`

**Remove:** delete the CloudFormation stack.

Keep it to one server: sessions are in that server's memory.
