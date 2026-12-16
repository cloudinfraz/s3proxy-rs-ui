// Generated from contracts/admin-openapi.json. Do not edit.
import type { operations as OpenApiOperations } from '../schema'

export type OperationId = keyof OpenApiOperations
export const operationMetadata = {
  "listAdminKeys": {
    "method": "GET",
    "path": "/admin/api-keys",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "createAdminKey": {
    "method": "POST",
    "path": "/admin/api-keys",
    "responseBudget": "object",
    "successes": [
      {
        "status": 201,
        "kind": "json"
      }
    ]
  },
  "deleteAdminKey": {
    "method": "DELETE",
    "path": "/admin/api-keys/{key_name}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "getAdminKey": {
    "method": "GET",
    "path": "/admin/api-keys/{key_name}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updateAdminKey": {
    "method": "PUT",
    "path": "/admin/api-keys/{key_name}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "listAuditEvents": {
    "method": "GET",
    "path": "/admin/audit",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listBackends": {
    "method": "GET",
    "path": "/admin/backends",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "createBackend": {
    "method": "POST",
    "path": "/admin/backends",
    "responseBudget": "object",
    "successes": [
      {
        "status": 201,
        "kind": "json"
      }
    ]
  },
  "deleteBackend": {
    "method": "DELETE",
    "path": "/admin/backends/{name}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "getBackend": {
    "method": "GET",
    "path": "/admin/backends/{name}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updateBackend": {
    "method": "PUT",
    "path": "/admin/backends/{name}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "bootstrapAdminKey": {
    "method": "POST",
    "path": "/admin/bootstrap/api-key",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "deleteBucketPolicy": {
    "method": "DELETE",
    "path": "/admin/buckets/{bucket}/policy",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "getBucketPolicy": {
    "method": "GET",
    "path": "/admin/buckets/{bucket}/policy",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "setBucketPolicy": {
    "method": "PUT",
    "path": "/admin/buckets/{bucket}/policy",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "getCapabilities": {
    "method": "GET",
    "path": "/admin/capabilities",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listCredentials": {
    "method": "GET",
    "path": "/admin/credentials",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "createCredential": {
    "method": "POST",
    "path": "/admin/credentials",
    "responseBudget": "object",
    "successes": [
      {
        "status": 201,
        "kind": "json"
      }
    ]
  },
  "deleteCredential": {
    "method": "DELETE",
    "path": "/admin/credentials/{access_key}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "getCredential": {
    "method": "GET",
    "path": "/admin/credentials/{access_key}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updateCredential": {
    "method": "PUT",
    "path": "/admin/credentials/{access_key}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "attachPolicy": {
    "method": "POST",
    "path": "/admin/credentials/{access_key}/policies",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      },
      {
        "status": 201,
        "kind": "json"
      }
    ]
  },
  "detachPolicy": {
    "method": "DELETE",
    "path": "/admin/credentials/{access_key}/policies/{name}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "rotateCredentialSecret": {
    "method": "POST",
    "path": "/admin/credentials/{credential_id}/rotate-secret",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "adminHealth": {
    "method": "GET",
    "path": "/admin/health",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "controlOpenApi": {
    "method": "GET",
    "path": "/admin/openapi.json",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listPolicies": {
    "method": "GET",
    "path": "/admin/policies",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "createPolicy": {
    "method": "POST",
    "path": "/admin/policies",
    "responseBudget": "document",
    "successes": [
      {
        "status": 201,
        "kind": "json"
      }
    ]
  },
  "policyPreflight": {
    "method": "GET",
    "path": "/admin/policies/preflight",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "deletePolicy": {
    "method": "DELETE",
    "path": "/admin/policies/{name}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "getPolicy": {
    "method": "GET",
    "path": "/admin/policies/{name}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updatePolicy": {
    "method": "PUT",
    "path": "/admin/policies/{name}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "simulatePolicy": {
    "method": "POST",
    "path": "/admin/policy/simulate",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listRoles": {
    "method": "GET",
    "path": "/admin/roles",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "createRole": {
    "method": "POST",
    "path": "/admin/roles",
    "responseBudget": "document",
    "successes": [
      {
        "status": 201,
        "kind": "json"
      }
    ]
  },
  "deleteRole": {
    "method": "DELETE",
    "path": "/admin/roles/{role_id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "getRole": {
    "method": "GET",
    "path": "/admin/roles/{role_id}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "setRoleEnabled": {
    "method": "PUT",
    "path": "/admin/roles/{role_id}/enabled",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "attachRolePolicy": {
    "method": "POST",
    "path": "/admin/roles/{role_id}/policies",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "detachRolePolicy": {
    "method": "DELETE",
    "path": "/admin/roles/{role_id}/policies/{policy_name}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "retireRoleSessions": {
    "method": "POST",
    "path": "/admin/roles/{role_id}/retire-sessions",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updateRoleSettings": {
    "method": "PUT",
    "path": "/admin/roles/{role_id}/settings",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updateRoleTrust": {
    "method": "PUT",
    "path": "/admin/roles/{role_id}/trust",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "logout": {
    "method": "DELETE",
    "path": "/admin/session",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "getSession": {
    "method": "GET",
    "path": "/admin/session",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "login": {
    "method": "POST",
    "path": "/admin/session/login",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listAuditEventPage": {
    "method": "GET",
    "path": "/admin/ui/audit-events",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listBackendOptions": {
    "method": "GET",
    "path": "/admin/ui/backend-options",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "getBackendOption": {
    "method": "GET",
    "path": "/admin/ui/backend-options/{backend_id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listBackendProjections": {
    "method": "GET",
    "path": "/admin/ui/backends",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "createBackendForUi": {
    "method": "POST",
    "path": "/admin/ui/backends",
    "responseBudget": "object",
    "successes": [
      {
        "status": 201,
        "kind": "json"
      }
    ]
  },
  "getBackendProjection": {
    "method": "GET",
    "path": "/admin/ui/backends/{name}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updateBackendForUi": {
    "method": "PUT",
    "path": "/admin/ui/backends/{name}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listAdminBucketPolicies": {
    "method": "GET",
    "path": "/admin/ui/bucket-policies",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "deleteReviewedAdminDirectBucketPolicy": {
    "method": "DELETE",
    "path": "/admin/ui/bucket-policies/direct/{bucket}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "getAdminDirectBucketPolicy": {
    "method": "GET",
    "path": "/admin/ui/bucket-policies/direct/{bucket}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updateReviewedAdminDirectBucketPolicy": {
    "method": "PUT",
    "path": "/admin/ui/bucket-policies/direct/{bucket}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "deleteReviewedAdminVirtualBucketPolicy": {
    "method": "DELETE",
    "path": "/admin/ui/bucket-policies/virtual/{bucket_id}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "getAdminVirtualBucketPolicy": {
    "method": "GET",
    "path": "/admin/ui/bucket-policies/virtual/{bucket_id}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updateReviewedAdminVirtualBucketPolicy": {
    "method": "PUT",
    "path": "/admin/ui/bucket-policies/virtual/{bucket_id}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listIdentityProjections": {
    "method": "GET",
    "path": "/admin/ui/identities",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "getAdminIdentityCleanupSummary": {
    "method": "GET",
    "path": "/admin/ui/identities/cleanup-summary",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "deleteReviewedAdminIdentity": {
    "method": "DELETE",
    "path": "/admin/ui/identities/{credential_id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "getIdentityProjection": {
    "method": "GET",
    "path": "/admin/ui/identities/{credential_id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "getAdminIdentityDeletionReview": {
    "method": "GET",
    "path": "/admin/ui/identities/{credential_id}/deletion-review",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "detachReviewedAdminIdentityPolicy": {
    "method": "DELETE",
    "path": "/admin/ui/identities/{credential_id}/policies",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listAdminIdentityPolicies": {
    "method": "GET",
    "path": "/admin/ui/identities/{credential_id}/policies",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "attachReviewedAdminIdentityPolicy": {
    "method": "POST",
    "path": "/admin/ui/identities/{credential_id}/policies",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listIdentityProjectionPage": {
    "method": "GET",
    "path": "/admin/ui/identity-pages",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "reviewMappingBackend": {
    "method": "GET",
    "path": "/admin/ui/mapping-backends/{id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "getAdminOverview": {
    "method": "GET",
    "path": "/admin/ui/overview",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listAdminPolicies": {
    "method": "GET",
    "path": "/admin/ui/policies",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "createAdminPolicy": {
    "method": "POST",
    "path": "/admin/ui/policies",
    "responseBudget": "document",
    "successes": [
      {
        "status": 201,
        "kind": "json"
      }
    ]
  },
  "getAdminPolicyCleanupSummary": {
    "method": "GET",
    "path": "/admin/ui/policies/cleanup-summary",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "preflightAdminPolicies": {
    "method": "GET",
    "path": "/admin/ui/policies/preflight",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "simulateAdminIdentityPolicies": {
    "method": "POST",
    "path": "/admin/ui/policies/simulate",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "validateAdminPolicyDraft": {
    "method": "POST",
    "path": "/admin/ui/policies/validate",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "deleteReviewedAdminPolicy": {
    "method": "DELETE",
    "path": "/admin/ui/policies/{policy_id}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "getAdminPolicy": {
    "method": "GET",
    "path": "/admin/ui/policies/{policy_id}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updateReviewedAdminPolicy": {
    "method": "PUT",
    "path": "/admin/ui/policies/{policy_id}",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "getAdminReadiness": {
    "method": "GET",
    "path": "/admin/ui/readiness",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listRolePolicyOptions": {
    "method": "GET",
    "path": "/admin/ui/role-policies",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listAdminRoles": {
    "method": "GET",
    "path": "/admin/ui/roles",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "createAdminRole": {
    "method": "POST",
    "path": "/admin/ui/roles",
    "responseBudget": "object",
    "successes": [
      {
        "status": 201,
        "kind": "json"
      }
    ]
  },
  "deleteReviewedRole": {
    "method": "DELETE",
    "path": "/admin/ui/roles/{role_id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "getAdminRole": {
    "method": "GET",
    "path": "/admin/ui/roles/{role_id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "setReviewedRoleEnabled": {
    "method": "PUT",
    "path": "/admin/ui/roles/{role_id}/enabled",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "detachReviewedRolePolicy": {
    "method": "DELETE",
    "path": "/admin/ui/roles/{role_id}/policies",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "attachReviewedRolePolicy": {
    "method": "POST",
    "path": "/admin/ui/roles/{role_id}/policies",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "retireReviewedRoleSessions": {
    "method": "POST",
    "path": "/admin/ui/roles/{role_id}/retire-sessions",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updateReviewedRoleSettings": {
    "method": "PUT",
    "path": "/admin/ui/roles/{role_id}/settings",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "replaceReviewedRoleTrust": {
    "method": "PUT",
    "path": "/admin/ui/roles/{role_id}/trust",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listVirtualMappings": {
    "method": "GET",
    "path": "/admin/ui/virtual-buckets",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "createVirtualMapping": {
    "method": "POST",
    "path": "/admin/ui/virtual-buckets",
    "responseBudget": "object",
    "successes": [
      {
        "status": 201,
        "kind": "json"
      }
    ]
  },
  "deleteVirtualMapping": {
    "method": "DELETE",
    "path": "/admin/ui/virtual-buckets/{id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "getVirtualMapping": {
    "method": "GET",
    "path": "/admin/ui/virtual-buckets/{id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "updateVirtualMapping": {
    "method": "PUT",
    "path": "/admin/ui/virtual-buckets/{id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "listVirtualBuckets": {
    "method": "GET",
    "path": "/admin/virtual-buckets",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "createVirtualBucket": {
    "method": "POST",
    "path": "/admin/virtual-buckets",
    "responseBudget": "object",
    "successes": [
      {
        "status": 201,
        "kind": "json"
      }
    ]
  },
  "deleteVirtualBucket": {
    "method": "DELETE",
    "path": "/admin/virtual-buckets/{bucket_id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "updateVirtualBucket": {
    "method": "PUT",
    "path": "/admin/virtual-buckets/{bucket_id}",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "deleteVirtualBucketPolicy": {
    "method": "DELETE",
    "path": "/admin/virtual-buckets/{bucket_id}/policy",
    "responseBudget": "object",
    "successes": [
      {
        "status": 204,
        "kind": "empty"
      }
    ]
  },
  "getVirtualBucketPolicy": {
    "method": "GET",
    "path": "/admin/virtual-buckets/{bucket_id}/policy",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "setVirtualBucketPolicy": {
    "method": "PUT",
    "path": "/admin/virtual-buckets/{bucket_id}/policy",
    "responseBudget": "document",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "publicHealth": {
    "method": "GET",
    "path": "/health",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "json"
      }
    ]
  },
  "liveness": {
    "method": "GET",
    "path": "/healthz",
    "responseBudget": "object",
    "successes": [
      {
        "status": 200,
        "kind": "empty"
      }
    ]
  }
} as const satisfies Record<OperationId, { readonly method: string; readonly path: string; readonly responseBudget: 'object' | 'document'; readonly successes: readonly { readonly status: number; readonly kind: 'json' | 'empty' }[] }>
