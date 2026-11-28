# Folder actions

Open the **⋯** button to the right of a folder in the webmail sidebar. On a phone, tap the menu button at the top left to show the folders. Expand **More** to find Archive, Spam, and Trash.

| Action | What happens |
| --- | --- |
| **Mark all as read** | Marks the messages in that folder as read. |
| **Empty folder** | Moves the folder’s messages to Trash. The folder stays in the sidebar. You can move messages back out of Trash. |
| **Empty Trash now** | Permanently removes the confirmed messages from Trash on the mail server. This also removes them from other clients that sync the same mailbox. |

Before emptying a folder, check the mailbox, folder, and message count in the confirmation. Cancel to leave the messages where they are. Messages that arrive after the preview stay in the folder.

**All Mail** and **Starred** show messages from multiple folders. Open a source folder to empty it.

Emptying Trash removes the messages from the live mailbox. Your provider’s backups and retention policy determine how long separate copies are kept.

If webmail reports that your server cannot safely empty a folder, it leaves the messages in place. IMAP4rev2 supports both folder actions. With IMAP4rev1, moving a whole folder requires MOVE or UIDPLUS, and emptying Trash requires UIDPLUS. A local hMailServer installation on Windows can perform both actions through its mailbox API.
