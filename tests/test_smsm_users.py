import sqlite3
import unittest
from contextlib import closing

from poc.dt_backend import read_users, save_account_id


class SmsmUsersTest(unittest.TestCase):
    def test_account_id_matches_save_files(self):
        # 0x439f83aa33bb517c in the console database is 7c51bb33aa839f43 inside param.sfo.
        self.assertEqual(save_account_id(4872758088873759100), "7c51bb33aa839f43")
        self.assertEqual(save_account_id(None), "")
        self.assertEqual(save_account_id(0), "")

    def test_users_include_account_id_without_email(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("CREATE TABLE user_info_tbl (user_id INTEGER, user_name TEXT, account_id INTEGER, login_id TEXT, online_id TEXT)")
            db.execute("INSERT INTO user_info_tbl VALUES (418488367, 'Player', 4872758088873759100, 'someone@example.com', 'Player')")
            db.execute("INSERT INTO user_info_tbl VALUES (418488368, '', NULL, 'other@example.com', 'Online2')")
            users = read_users(db)
        self.assertEqual(users[0], {"id": "18f1a030", "name": "Online2"})
        self.assertEqual(users[1], {"id": "18f1a02f", "name": "Player", "accountId": "7c51bb33aa839f43"})

    def test_old_databases_without_account_column(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("CREATE TABLE user_info_tbl (user_id INTEGER, user_name TEXT, login_id TEXT, online_id TEXT)")
            db.execute("INSERT INTO user_info_tbl VALUES (1, 'A', 'a', 'a')")
            self.assertEqual(read_users(db), [{"id": "00000001", "name": "A"}])


if __name__ == "__main__":
    unittest.main()
