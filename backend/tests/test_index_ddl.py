"""Pure tests (no database) for the only module that may change a user's database structure."""
import pytest
from sqlalchemy.exc import OperationalError

from app.services import index_ddl as ddl
from app.services.index_ddl import DDLRefused, IndexSpec, LiveState


def details(**over):
    d = {
        "table": "orders", "index_name": "idx_orders_customer_id",
        "columns": [{"name": "customer_id", "direction": "ASC"}],
        "create_sql": "CREATE INDEX `idx_orders_customer_id` ON `orders` (`customer_id`)",
    }
    d.update(over)
    return d


SPEC = IndexSpec("orders", "idx_orders_customer_id", (("customer_id", "ASC"),))


class TestStatementShapes:
    def test_create_has_exactly_the_online_form(self):
        assert ddl.build_create(SPEC) == "CREATE INDEX `idx_orders_customer_id` ON `orders` (`customer_id`) ALGORITHM=INPLACE LOCK=NONE"

    def test_create_keeps_column_order_and_desc(self):
        spec = IndexSpec("orders", "idx_o", (("status", "ASC"), ("created_at", "DESC")))
        assert ddl.build_create(spec) == "CREATE INDEX `idx_o` ON `orders` (`status`, `created_at` DESC) ALGORITHM=INPLACE LOCK=NONE"

    def test_drop_names_the_index_and_table(self):
        assert ddl.build_drop(SPEC) == "DROP INDEX `idx_orders_customer_id` ON `orders` ALGORITHM=INPLACE LOCK=NONE"

    def test_built_statements_pass_the_last_gate(self):
        spec = IndexSpec("t$1", "idx_a_b", (("a", "ASC"), ("b", "DESC")))
        assert ddl.assert_allowed(ddl.build_create(spec)) == ddl.build_create(spec)
        assert ddl.assert_allowed(ddl.build_drop(spec)) == ddl.build_drop(spec)


class TestSpecFromDetails:
    def test_accepts_a_consistent_recommendation(self):
        spec = ddl.spec_from_details(details())
        assert spec == SPEC and spec.column_names == ["customer_id"]

    def test_refuses_when_shown_sql_does_not_match(self):
        with pytest.raises(DDLRefused, match="does not match"):
            ddl.spec_from_details(details(create_sql="CREATE INDEX `idx_orders_customer_id` ON `orders` (`other`)"))

    def test_refuses_when_shown_sql_has_extra_statement(self):
        with pytest.raises(DDLRefused):
            ddl.spec_from_details(details(create_sql="CREATE INDEX `idx_orders_customer_id` ON `orders` (`customer_id`); DROP TABLE orders"))

    @pytest.mark.parametrize("field,value", [
        ("table", "orders`; DROP TABLE x; --"),
        ("table", "or ders"),
        ("table", ""),
        ("table", "t" * 65),
        ("index_name", "idx` ON `orders` (`a`); DROP DATABASE d; -- "),
        ("index_name", "idx-1"),
        ("columns", [{"name": "a`b", "direction": "ASC"}]),
        ("columns", [{"name": "a b", "direction": "ASC"}]),
    ])
    def test_refuses_injection_and_odd_identifiers(self, field, value):
        with pytest.raises(DDLRefused):
            ddl.spec_from_details(details(**{field: value}))

    def test_refuses_empty_duplicate_and_too_many_columns(self):
        for cols in ([], [{"name": "a"}, {"name": "A"}], [{"name": f"c{i}"} for i in range(ddl.MAX_COLUMNS + 1)]):
            with pytest.raises(DDLRefused):
                ddl.spec_from_details(details(columns=cols))

    def test_refuses_incomplete_details(self):
        with pytest.raises(DDLRefused, match="incomplete"):
            ddl.spec_from_details({"table": "orders"})
        with pytest.raises(DDLRefused, match="incomplete"):
            ddl.spec_from_details({})


class TestLastGate:
    @pytest.mark.parametrize("sql", [
        "DROP TABLE `orders`",
        "DROP DATABASE `querylens_demo`",
        "TRUNCATE TABLE `orders`",
        "ALTER TABLE `orders` ADD INDEX `i` (`a`)",
        "ALTER TABLE `orders` DROP INDEX `i`",
        "CREATE UNIQUE INDEX `i` ON `orders` (`a`) ALGORITHM=INPLACE LOCK=NONE",
        "CREATE FULLTEXT INDEX `i` ON `orders` (`a`) ALGORITHM=INPLACE LOCK=NONE",
        "CREATE INDEX `i` ON `orders` (`a`)",                                         # no online clause
        "CREATE INDEX `i` ON `orders` (`a`) ALGORITHM=COPY LOCK=SHARED",
        "CREATE INDEX `i` ON `orders` (`a`) ALGORITHM=INPLACE LOCK=NONE; DROP TABLE `orders`",
        "CREATE INDEX `i` ON `orders` (`a`) ALGORITHM=INPLACE LOCK=NONE -- x",
        "CREATE INDEX `i` ON `orders` (`a`) ALGORITHM=INPLACE LOCK=NONE\nDROP TABLE `orders`",
        "create index `i` on `orders` (`a`) ALGORITHM=INPLACE LOCK=NONE",
        "CREATE INDEX i ON orders (a) ALGORITHM=INPLACE LOCK=NONE",                  # unquoted
        "CREATE INDEX `i` ON `db`.`orders` (`a`) ALGORITHM=INPLACE LOCK=NONE",        # qualified names
        "CREATE INDEX `i` ON `orders` (`a`(10)) ALGORITHM=INPLACE LOCK=NONE",         # prefix length
        "CREATE INDEX `i` ON `orders` ((a + 1)) ALGORITHM=INPLACE LOCK=NONE",          # functional key
        "CREATE INDEX `i``x` ON `orders` (`a`) ALGORITHM=INPLACE LOCK=NONE",          # backtick in name
        "DROP INDEX `i` ON `orders`",
        "DROP INDEX `i` ON `orders` ALGORITHM=COPY LOCK=SHARED",
        "DROP INDEX `i`, `j` ON `orders` ALGORITHM=INPLACE LOCK=NONE",
        "DROP INDEX `i` ON `orders` ALGORITHM=INPLACE LOCK=NONE; DROP INDEX `j` ON `orders` ALGORITHM=INPLACE LOCK=NONE",
        "SELECT 1",
        "",
        None,
    ])
    def test_refuses_everything_but_the_two_shapes(self, sql):
        with pytest.raises(DDLRefused):
            ddl.assert_allowed(sql)

    def test_never_drops_the_primary_key(self):
        with pytest.raises(DDLRefused, match="PRIMARY"):
            ddl.assert_allowed("DROP INDEX `PRIMARY` ON `orders` ALGORITHM=INPLACE LOCK=NONE")
        with pytest.raises(DDLRefused, match="PRIMARY"):
            ddl.assert_allowed("DROP INDEX `primary` ON `orders` ALGORITHM=INPLACE LOCK=NONE")

    def test_run_ddl_refuses_before_connecting(self):
        class Boom:
            @property
            def engine(self):
                raise AssertionError("must not touch the database")
        with pytest.raises(DDLRefused):
            ddl.run_ddl(Boom(), "db", "DROP TABLE `orders`", "drop")


def state(**over):
    s = LiveState(table_exists=True, engine="InnoDB", est_rows=50_000, columns={"customer_id", "status", "id"},
                  indexes={"PRIMARY": ["id"]})
    for k, v in over.items():
        setattr(s, k, v)
    return s


class TestConflicts:
    def codes(self, s, spec=SPEC):
        return [c.code for c in ddl.conflicts_for_create(s, spec)]

    def test_clean_table_has_no_conflict(self):
        assert self.codes(state()) == []

    def test_missing_table_and_columns(self):
        assert self.codes(state(table_exists=False)) == ["no_table"]
        assert "no_column" in self.codes(state(columns={"id"}))

    def test_name_taken_even_with_different_case(self):
        assert "name_exists" in self.codes(state(indexes={"PRIMARY": ["id"], "IDX_ORDERS_CUSTOMER_ID": ["status"]}))

    def test_an_index_that_already_leads_with_the_columns_is_equivalent(self):
        assert "equivalent" in self.codes(state(indexes={"PRIMARY": ["id"], "idx_other": ["customer_id", "status"]}))

    def test_an_index_that_only_contains_the_column_later_is_not_equivalent(self):
        assert self.codes(state(indexes={"PRIMARY": ["id"], "idx_other": ["status", "customer_id"]})) == []

    def test_table_size_cap_is_inclusive_of_the_limit(self):
        assert self.codes(state(est_rows=ddl.MAX_TABLE_ROWS)) == []
        assert self.codes(state(est_rows=ddl.MAX_TABLE_ROWS + 1)) == ["too_large"]
        assert self.codes(state(est_rows=None)) == []

    def test_only_innodb_is_built_online(self):
        assert self.codes(state(engine="MyISAM")) == ["engine"]

    def test_index_matches_requires_same_columns(self):
        assert ddl.index_matches(state(indexes={"idx_orders_customer_id": ["customer_id"]}), SPEC)
        assert not ddl.index_matches(state(indexes={"idx_orders_customer_id": ["status"]}), SPEC)
        assert not ddl.index_matches(state(), SPEC)
        assert ddl.index_exists(state(indexes={"idx_orders_customer_id": ["status"]}), SPEC)


def db_error(code, msg="boom"):
    class Orig(Exception):
        pass
    return OperationalError("stmt", {}, Orig(code, msg))


class TestErrorTranslation:
    def test_permission_error_names_the_privilege_and_promises_no_grant_change(self):
        e = ddl.translate_ddl_error(db_error(1142, "INDEX command denied to user 'x'@'h' for table 't'"), "shop", "create an index")
        assert "INDEX privilege" in str(e) and "never changes database permissions" in str(e) and e.code == 1142

    def test_lock_wait_message(self):
        e = ddl.translate_ddl_error(db_error(1205), "shop", "create an index")
        assert str(ddl.LOCK_WAIT_SECONDS) in str(e) and "Try again" in str(e)

    def test_online_refusal_and_lost_connection_and_unknown(self):
        assert "rather than lock the table" in str(ddl.translate_ddl_error(db_error(1846, "x"), "d", "w"))
        assert "outcome is unknown" in str(ddl.translate_ddl_error(db_error(2013), "d", "w"))
        assert "MySQL error 9999: odd" in str(ddl.translate_ddl_error(db_error(9999, "odd"), "d", "w"))
